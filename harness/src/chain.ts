import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { combineTokens, runSession, type SessionMetrics } from './agents.ts';
import { ciFeedbackPrompt, runCi, type CiResult } from './ci.ts';
import { LIMITS, MODELS, RAW_ROOT, loadProject, type RunSpec } from './config.ts';
import { evaluateSnapshot } from './evaluate.ts';
import { ensureDir, log, readJson, sh, writeJson } from './util.ts';
import { createWorkspace, ensureMounted, git, releaseWorkspace, resetTo, snapshot, type Workspace } from './workspace.ts';

export class RateLimitError extends Error {
	harness: string;
	constructor(harness: string, msg: string) {
		super(msg);
		this.harness = harness;
	}
}

export interface TicketState {
	index: number;
	status: 'pending' | 'done' | 'infra-failed';
	attempts: number;
}

export interface RunState {
	spec: RunSpec;
	status: 'pending' | 'running' | 'done' | 'failed';
	workspace: Workspace | null;
	tickets: TicketState[];
	startedAt: string | null;
	finishedAt: string | null;
	error: string | null;
}

export const runDir = (runId: string) => join(RAW_ROOT, runId);
const statePath = (runId: string) => join(runDir(runId), 'state.json');

export function loadState(spec: RunSpec): RunState {
	const project = loadProject(spec.project);
	return readJson<RunState>(statePath(spec.runId), {
		spec,
		status: 'pending',
		workspace: null,
		tickets: project.tickets.map((_, i) => ({ index: i + 1, status: 'pending', attempts: 0 })),
		startedAt: null,
		finishedAt: null,
		error: null,
	});
}
export const saveState = (s: RunState) => writeJson(statePath(s.spec.runId), s);

export function ticketPrompt(ticketMarkdown: string): string {
	return [
		'You are a software engineer on the team that maintains this repository (your current working directory).',
		'Please implement the following ticket.',
		'',
		'<ticket>',
		ticketMarkdown.trim(),
		'</ticket>',
		'',
		'Work autonomously: nobody is available to answer questions, so make reasonable decisions yourself.',
		'When you are done, reply with a short summary of what you changed.',
	].join('\n');
}

export type EvalJob = () => Promise<void>;

/** Run (or resume) one chain: tickets 1..n sequentially in one workspace, fresh agent session per ticket. */
export async function runChain(spec: RunSpec, enqueueEval: (job: EvalJob) => void): Promise<RunState> {
	const project = loadProject(spec.project);
	const model = MODELS[spec.model];
	const state = loadState(spec);
	state.status = 'running';
	state.startedAt ??= new Date().toISOString();
	if (!(await ensureMounted(state.workspace))) {
		if (state.tickets.some((t) => t.status === 'done')) throw new Error(`workspace of ${spec.runId} is gone but tickets are done`);
		state.workspace = await createWorkspace(project, spec.arm);
		writeJson(join(runDir(spec.runId), 'workspace.json'), state.workspace);
	}
	saveState(state);
	const dir = state.workspace!.dir;

	for (const t of state.tickets) {
		if (t.status !== 'pending') continue;
		const k = t.index;
		const ticket = project.tickets[k - 1];
		const tdir = ensureDir(join(runDir(spec.runId), `t${k}`));
		t.attempts++;
		saveState(state);
		await resetTo(dir, `t${k - 1}`);
		const prompt = ticketPrompt(readFileSync(join(project.root, ticket.file), 'utf8'));
		writeFileSync(join(tdir, 'prompt.md'), prompt);
		const attempt = t.attempts;
		log(`[${spec.runId}] t${k} attempt ${attempt}: agent start`);
		const tStart = Date.now();

		const sessions: SessionMetrics[] = [];
		const cis: CiResult[] = [];
		const s0 = await runSession({
			model,
			dir,
			prompt,
			resumeId: null,
			logFile: join(tdir, `a${attempt}-agent-0.jsonl`),
			timeoutMs: LIMITS.sessionTimeoutMs,
		});
		sessions.push(s0);
		if (s0.isError && !s0.timedOut) {
			if (s0.rateLimited) {
				t.attempts--; // rate limits do not count as attempts
				saveState(state);
				throw new RateLimitError(model.harness, s0.errorText ?? 'rate limited');
			}
			if (t.attempts < 3 && (s0.turns ?? 0) <= 1) {
				log(`[${spec.runId}] t${k}: infra error, will retry: ${s0.errorText?.slice(0, 200)}`);
				saveState(state);
				throw new Error(`infra error on t${k}: ${s0.errorText?.slice(0, 300)}`);
			}
		}
		let ci = await runCi(dir, project.commands.ci, join(tdir, `a${attempt}-ci-0.log`));
		cis.push(ci);
		let round = 0;
		let sessionId = s0.sessionId;
		while (!ci.passed && round < LIMITS.ciRounds && sessionId) {
			round++;
			log(`[${spec.runId}] t${k}: CI red (arch=${ci.archFailure}) -> feedback round ${round}`);
			const sr = await runSession({
				model,
				dir,
				prompt: ciFeedbackPrompt(ci, project.commands.ci),
				resumeId: sessionId,
				logFile: join(tdir, `a${attempt}-agent-ci${round}.jsonl`),
				timeoutMs: LIMITS.ciFixTimeoutMs,
			});
			sessions.push(sr);
			if (sr.isError && sr.rateLimited) {
				t.attempts--;
				saveState(state);
				throw new RateLimitError(model.harness, sr.errorText ?? 'rate limited');
			}
			sessionId = sr.sessionId ?? sessionId;
			ci = await runCi(dir, project.commands.ci, join(tdir, `a${attempt}-ci-${round}.log`));
			cis.push(ci);
		}
		const sha = await snapshot(dir, `t${k}`, `${ticket.id}`);
		const wallMs = Date.now() - tStart;
		const tokens = combineTokens(sessions);
		const summary = {
			runId: spec.runId,
			ticket: ticket.id,
			index: k,
			attempt,
			sha,
			wallMs,
			agentWallMs: sessions.reduce((a, s) => a + s.wallMs, 0),
			apiMs: sessions.reduce((a, s) => a + (s.apiMs ?? 0), 0),
			ciRounds: round,
			ciFirstPass: cis[0].passed,
			ciFinalPass: ci.passed,
			ciArchFailures: cis.map((c) => c.archFailure),
			ciPassedSeq: cis.map((c) => c.passed),
			sessions: sessions.map((s) => ({
				sessionId: s.sessionId,
				servedModels: s.servedModels,
				isError: s.isError,
				timedOut: s.timedOut,
				turns: s.turns,
				wallMs: s.wallMs,
				tokens: s.tokens,
				reportedCostUsd: s.reportedCostUsd,
				toolCalls: s.toolCalls,
				subagents: s.subagents,
				permissionDenials: s.permissionDenials,
				errorText: s.errorText?.slice(0, 500) ?? null,
			})),
			tokens,
			reportedCostUsd: sessions.reduce((a, s) => a + (s.reportedCostUsd ?? 0), 0),
			servedModels: [...new Set(sessions.flatMap((s) => s.servedModels))],
			finalText: sessions[sessions.length - 1].finalText.slice(0, 4000),
		};
		writeJson(join(tdir, 'ticket.json'), summary);
		t.status = 'done';
		saveState(state);
		log(`[${spec.runId}] t${k}: done in ${(wallMs / 60000).toFixed(1)} min, CI ${ci.passed ? 'green' : 'red'} after ${round} rounds`);

	}

	// archive the workspace history (without node_modules) for post-hoc analysis
	await git(dir, `bundle create "${join(runDir(spec.runId), 'repo.bundle')}" --all`);
	state.status = 'done';
	state.finishedAt = new Date().toISOString();
	saveState(state);
	// Unmount now (also force-closes anything an agent left running); evaluateChain re-attaches the image.
	await releaseWorkspace(state.workspace);
	// Evaluate after the agent work is over, in the workspace itself (no clones, no leakage risk: no agent runs here any more).
	enqueueEval(() => evaluateChain(spec));
	return state;
}

/**
 * Evaluate every completed ticket snapshot of a chain that has no eval.json yet, in the chain's own workspace:
 * check out t<k>, evaluate (hidden tests are injected and removed again), restore the final snapshot.
 * Must only run when no agent is working in this workspace.
 */
export async function evaluateChain(spec: RunSpec): Promise<void> {
	const project = loadProject(spec.project);
	const state = loadState(spec);
	if (!(await ensureMounted(state.workspace))) throw new Error(`no workspace for ${spec.runId}`);
	const dir = state.workspace!.dir;
	const done = state.tickets.filter((t) => t.status === 'done');
	for (const t of done) {
		const outDir = join(runDir(spec.runId), `t${t.index}`, 'eval');
		if (existsSync(join(outDir, 'eval.json'))) continue;
		await resetTo(dir, `t${t.index}`);
		try {
			await evaluateSnapshot({ project, evalDir: dir, ticketIndex: t.index, outDir });
		} catch (e) {
			writeJson(join(outDir, 'eval-error.json'), { error: String((e as Error)?.stack ?? e) });
		}
	}
	const last = done.at(-1);
	await resetTo(dir, last ? `t${last.index}` : 't0');
	// Unmount once the chain is finished and evaluated (images stay on disk; ensureMounted re-attaches on demand).
	if (state.status === 'done') await releaseWorkspace(state.workspace);
	log(`[${spec.runId}] evaluated ${done.length} snapshots`);
}

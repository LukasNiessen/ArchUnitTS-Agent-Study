import { copyFileSync, existsSync, readdirSync, readFileSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CLAUDE_BIN, CODEX_BIN, PAPER_ROOT, type ModelConfig } from './config.ts';
import { cleanEnv, exec, writeJson } from './util.ts';

export interface SessionMetrics {
	harness: 'claude' | 'codex';
	requestedModel: string;
	servedModels: string[];
	sessionId: string | null;
	exitCode: number | null;
	timedOut: boolean;
	wallMs: number;
	apiMs: number | null;
	isError: boolean;
	errorText: string | null;
	rateLimited: boolean;
	finalText: string;
	turns: number | null;
	toolCalls: Record<string, number>;
	shellCommands: string[];
	filesTouched: string[];
	subagents: number;
	permissionDenials: number;
	tokens: {
		input: number; // uncached input
		cacheWrite: number;
		cacheRead: number;
		output: number;
		reasoning: number;
	};
	/** Harness-reported USD at list prices (Claude Code only; Codex: computed in analysis). */
	reportedCostUsd: number | null;
	initInfo: Record<string, unknown> | null;
}

const CLAUDE_SETTINGS = join(PAPER_ROOT, 'harness', 'claude-settings.json');

export function claudeArgs(model: ModelConfig, prompt: string, resumeId: string | null): string[] {
	const args = [
		'-p',
		prompt,
		'--model',
		model.model,
		'--output-format',
		'stream-json',
		'--verbose',
		'--permission-mode',
		'acceptEdits',
		'--permission-prompts',
		'none',
		'--setting-sources',
		'project',
		'--disable-slash-commands',
		'--settings',
		CLAUDE_SETTINGS,
	];
	if (model.effort) args.push('--effort', model.effort);
	if (resumeId) args.push('--resume', resumeId);
	return args;
}

export function codexArgs(model: ModelConfig, prompt: string, dir: string, resumeId: string | null): string[] {
	const common = [
		'--json',
		'-m',
		model.model,
		'--ignore-user-config',
		'--skip-git-repo-check',
		'-c',
		`model_reasoning_effort="${model.effort ?? 'medium'}"`,
	];
	if (resumeId) {
		return ['exec', 'resume', resumeId, ...common, '-c', 'sandbox_mode="workspace-write"', prompt];
	}
	return ['exec', ...common, '--sandbox', 'workspace-write', '-C', dir, prompt];
}

const RATE_LIMIT_RE = /(usage limit|rate limit|rate_limit|429|too many requests|quota|limit reached|overloaded|529)/i;

export async function runSession(opts: {
	model: ModelConfig;
	dir: string;
	prompt: string;
	resumeId: string | null;
	logFile: string;
	timeoutMs: number;
}): Promise<SessionMetrics> {
	const { model, dir, prompt, resumeId, logFile, timeoutMs } = opts;
	// A ticket interrupted by a rate limit is re-run with the same attempt number. Keep the interrupted session's files
	// (renamed out of the *.jsonl / *.json globs) so its tokens still count in the study-level totals.
	if (existsSync(logFile)) {
		const tag = `.interrupted-${Date.now()}`;
		for (const f of [logFile, ...['.stderr.txt', '.rollout.jsonl', '.metrics.json'].map((x) => logFile.replace(/\.jsonl$/, x))])
			if (existsSync(f)) renameSync(f, f + tag);
	}
	const isClaude = model.harness === 'claude';
	const bin = isClaude ? CLAUDE_BIN : CODEX_BIN;
	const args = isClaude ? claudeArgs(model, prompt, resumeId) : codexArgs(model, prompt, dir, resumeId);
	const res = await exec(bin, args, {
		cwd: dir,
		env: cleanEnv(),
		timeoutMs,
		stdoutFile: logFile,
		stderrFile: logFile.replace(/\.jsonl$/, '.stderr.txt'),
		maxCapture: 200_000,
	});
	const lines = existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\n').filter(Boolean) : [];
	const events: any[] = [];
	for (const l of lines) {
		try {
			events.push(JSON.parse(l));
		} catch {
			/* non-JSON line */
		}
	}
	const metrics = isClaude ? parseClaude(events) : parseCodex(events);
	metrics.requestedModel = model.model;
	metrics.exitCode = res.exitCode;
	metrics.timedOut = res.timedOut;
	metrics.wallMs = res.durationMs;
	if (!metrics.isError && res.exitCode !== 0 && !res.timedOut) {
		metrics.isError = true;
		metrics.errorText = metrics.errorText ?? res.stderr.slice(-2000);
	}
	if (!isClaude && metrics.sessionId) {
		// Codex does not echo the served model in `exec --json`. Its rollout file records the model per turn context: keep a
		// copy next to the transcript and take the recorded model(s) as servedModels (as recorded by the client).
		const rollout = findCodexRollout(metrics.sessionId);
		if (rollout) {
			copyFileSync(rollout, logFile.replace(/\.jsonl$/, '.rollout.jsonl'));
			metrics.servedModels = [...new Set([...readFileSync(rollout, 'utf8').matchAll(/"model":"([^"]+)"/g)].map((m) => m[1]!))];
		}
	}
	const errBlob = `${metrics.errorText ?? ''}\n${res.stderr.slice(-4000)}`;
	metrics.rateLimited = metrics.isError && RATE_LIMIT_RE.test(errBlob);
	writeJson(logFile.replace(/\.jsonl$/, '.metrics.json'), metrics);
	return metrics;
}

function emptyMetrics(harness: 'claude' | 'codex'): SessionMetrics {
	return {
		harness,
		requestedModel: '',
		servedModels: [],
		sessionId: null,
		exitCode: null,
		timedOut: false,
		wallMs: 0,
		apiMs: null,
		isError: false,
		errorText: null,
		rateLimited: false,
		finalText: '',
		turns: null,
		toolCalls: {},
		shellCommands: [],
		filesTouched: [],
		subagents: 0,
		permissionDenials: 0,
		tokens: { input: 0, cacheWrite: 0, cacheRead: 0, output: 0, reasoning: 0 },
		reportedCostUsd: null,
		initInfo: null,
	};
}

export function parseClaude(events: any[]): SessionMetrics {
	const mtr = emptyMetrics('claude');
	const files = new Set<string>();
	for (const e of events) {
		if (e.type === 'system' && e.subtype === 'init') {
			mtr.sessionId = e.session_id ?? mtr.sessionId;
			mtr.initInfo = {
				model: e.model,
				permissionMode: e.permissionMode,
				tools: e.tools,
				mcp_servers: e.mcp_servers,
				claude_code_version: e.claude_code_version,
				cwd: e.cwd,
			};
		}
		if (e.type === 'assistant' && Array.isArray(e.message?.content)) {
			for (const c of e.message.content) {
				if (c.type !== 'tool_use') continue;
				mtr.toolCalls[c.name] = (mtr.toolCalls[c.name] ?? 0) + 1;
				if (c.name === 'Bash' && typeof c.input?.command === 'string') mtr.shellCommands.push(c.input.command);
				if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(c.name) && c.input?.file_path) files.add(c.input.file_path);
				if (c.name === 'Task' || c.name === 'Agent') mtr.subagents++;
			}
		}
		if (e.type === 'result') {
			mtr.sessionId = e.session_id ?? mtr.sessionId;
			mtr.isError = Boolean(e.is_error) || (e.subtype && e.subtype !== 'success');
			if (mtr.isError) mtr.errorText = typeof e.result === 'string' ? e.result : JSON.stringify(e).slice(0, 2000);
			mtr.finalText = typeof e.result === 'string' ? e.result : '';
			mtr.turns = e.num_turns ?? null;
			mtr.apiMs = e.duration_api_ms ?? null;
			mtr.reportedCostUsd = e.total_cost_usd ?? null;
			mtr.permissionDenials = Array.isArray(e.permission_denials) ? e.permission_denials.length : 0;
			// modelUsage aggregates main agent + subagents
			const mu = e.modelUsage ?? {};
			mtr.servedModels = Object.keys(mu);
			let input = 0,
				cw = 0,
				cr = 0,
				out = 0,
				think = 0;
			for (const k of Object.keys(mu)) {
				input += mu[k].inputTokens ?? 0;
				cw += mu[k].cacheCreationInputTokens ?? 0;
				cr += mu[k].cacheReadInputTokens ?? 0;
				out += mu[k].outputTokens ?? 0;
				think += mu[k].thinkingTokens ?? 0;
			}
			if (Object.keys(mu).length === 0 && e.usage) {
				input = e.usage.input_tokens ?? 0;
				cw = e.usage.cache_creation_input_tokens ?? 0;
				cr = e.usage.cache_read_input_tokens ?? 0;
				out = e.usage.output_tokens ?? 0;
			}
			mtr.tokens = { input, cacheWrite: cw, cacheRead: cr, output: out, reasoning: think };
		}
	}
	mtr.filesTouched = [...files];
	return mtr;
}

/** Locate the Codex rollout file of a thread (~/.codex/sessions/YYYY/MM/DD/rollout-<ts>-<thread>.jsonl), newest days first. */
export function findCodexRollout(threadId: string): string | null {
	const root = join(homedir(), '.codex', 'sessions');
	const desc = (d: string) => (existsSync(d) ? readdirSync(d).sort().reverse() : []);
	for (const y of desc(root))
		for (const m of desc(join(root, y)))
			for (const d of desc(join(root, y, m))) {
				const hit = readdirSync(join(root, y, m, d)).find((f) => f.endsWith(`${threadId}.jsonl`));
				if (hit) return join(root, y, m, d, hit);
			}
	return null;
}

/** Codex `turn.completed.usage` is cumulative per thread; callers compute deltas across resumes. */
export function parseCodex(events: any[]): SessionMetrics {
	const mtr = emptyMetrics('codex');
	const files = new Set<string>();
	let lastUsage: any = null;
	let turns = 0;
	for (const e of events) {
		if (e.type === 'thread.started') mtr.sessionId = e.thread_id;
		if (e.type === 'turn.completed') {
			lastUsage = e.usage;
			turns++;
		}
		if (e.type === 'turn.failed') {
			mtr.isError = true;
			mtr.errorText = typeof e.error?.message === 'string' ? e.error.message : JSON.stringify(e.error ?? e);
		}
		if (e.type === 'error' && !mtr.errorText) mtr.errorText = typeof e.message === 'string' ? e.message : JSON.stringify(e);
		if (e.type === 'item.completed' && e.item) {
			const it = e.item;
			mtr.toolCalls[it.type] = (mtr.toolCalls[it.type] ?? 0) + 1;
			if (it.type === 'command_execution' && typeof it.command === 'string') mtr.shellCommands.push(it.command);
			if (it.type === 'file_change' && Array.isArray(it.changes)) for (const c of it.changes) if (c.path) files.add(c.path);
			if (it.type === 'agent_message' && typeof it.text === 'string') mtr.finalText = it.text;
			if (/collab|agent_spawn|subagent|spawn_agent/i.test(it.type)) mtr.subagents++;
		}
	}
	if (lastUsage) {
		const cached = lastUsage.cached_input_tokens ?? 0;
		mtr.tokens = {
			input: Math.max(0, (lastUsage.input_tokens ?? 0) - cached),
			cacheWrite: lastUsage.cache_write_input_tokens ?? 0,
			cacheRead: cached,
			output: lastUsage.output_tokens ?? 0,
			reasoning: lastUsage.reasoning_output_tokens ?? 0,
		};
	}
	mtr.turns = turns;
	mtr.servedModels = []; // Codex does not echo the served model; requested model is authoritative
	return mtr;
}

/** Sum token metrics; for Codex resumes the later cumulative value replaces the earlier one. */
export function combineTokens(sessions: SessionMetrics[]): SessionMetrics['tokens'] {
	const t = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0, reasoning: 0 };
	if (sessions.length === 0) return t;
	if (sessions[0].harness === 'codex') {
		// cumulative per thread: take the last session that reported usage
		for (let i = sessions.length - 1; i >= 0; i--) {
			const s = sessions[i].tokens;
			if (s.input + s.cacheRead + s.output > 0) return { ...s };
		}
		return t;
	}
	for (const s of sessions) {
		t.input += s.tokens.input;
		t.cacheWrite += s.tokens.cacheWrite;
		t.cacheRead += s.tokens.cacheRead;
		t.output += s.tokens.output;
		t.reasoning += s.tokens.reasoning;
	}
	return t;
}

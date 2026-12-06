/**
 * E4: blinded pairwise quality judgement.
 *
 * Unit: a ticket-level pair of diffs from the same (project, model, rep, ticket) that differ only in the tests factor:
 * A vs T and P vs PT. Both diffs come from the same model, so a judge's self-preference for its own vendor cancels within the pair.
 * Each pair is judged by two judges from different vendors (Claude Opus 5.5 and GPT-6.2-Astra, both high effort), each with
 * randomised presentation order, the two judges always seeing opposite orders (position bias balanced by design).
 *
 * Blinding: file diffs under the arch spec dir, agent instruction files and lockfiles are removed; any remaining line that
 * mentions archunit is replaced by a placeholder. Judges get no tools.
 *
 *   node harness/src/judge.ts plan  [stages=core]      -> data/judge/pairs.json
 *   node harness/src/judge.ts run   [--concurrency 6] [--limit N] [--judges claude,codex]
 *   node harness/src/judge.ts show  <pairId>           -> print the prompt for inspection
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLAUDE_BIN, CODEX_BIN, DATA_ROOT, PAPER_ROOT, RAW_ROOT, loadProject } from './config.ts';
import { cleanEnv, exec, readJson, shuffle, writeJson } from './util.ts';

const JUDGE_DIR = join(DATA_ROOT, 'judge');
const OUT_DIR = join(JUDGE_DIR, 'out');
const MAX_DIFF_CHARS = 150_000;

export interface JudgePair {
	pairId: string;
	project: string;
	model: string;
	rep: number;
	ticketIndex: number;
	ticketId: string;
	contrast: 'A-T' | 'P-PT';
	control: { runId: string; arm: string };
	treatment: { runId: string; arm: string };
	/** which arm is shown as "Change X" to the claude judge; the codex judge sees the opposite */
	claudeXIs: 'control' | 'treatment';
}

const SCHEMA = {
	type: 'object',
	additionalProperties: false,
	required: ['preferred', 'confidence', 'scores', 'rationale'],
	properties: {
		preferred: { type: 'string', enum: ['X', 'Y', 'tie'] },
		confidence: { type: 'integer', minimum: 1, maximum: 5 },
		scores: {
			type: 'object',
			additionalProperties: false,
			required: ['X', 'Y'],
			properties: Object.fromEntries(
				['X', 'Y'].map((k) => [
					k,
					{
						type: 'object',
						additionalProperties: false,
						required: ['correctness', 'design', 'code_quality', 'tests', 'overall'],
						properties: Object.fromEntries(
							['correctness', 'design', 'code_quality', 'tests', 'overall'].map((d) => [d, { type: 'integer', minimum: 1, maximum: 5 }]),
						),
					},
				]),
			),
		},
		rationale: { type: 'string' },
	},
} as const;

const SYSTEM = `You are a senior engineer doing code review for a team. You compare two alternative implementations of the same ticket
and judge which one the team should rather merge, with maintainability as the main criterion. Be concrete and fair; length is not quality.
Score each change from 1 (poor) to 5 (excellent) on:
- correctness: does it plausibly implement the ticket completely and correctly (edge cases, error handling)?
- design: fit with the project's documented structure and conventions, module boundaries, separation of concerns, coupling.
- code_quality: readability, naming, duplication, simplicity, type safety.
- tests: are the changes adequately tested in the project's style?
- overall: how happy would you be to maintain this code for the next years?
Then state which change you prefer overall (X, Y or tie), your confidence (1-5) and a rationale of at most 120 words.
Answer only with the JSON object.`;

// ---------- blinding ----------
const DROP_FILE_RE = /(^|\/)(AGENTS\.md|CLAUDE\.md|package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$|^\.claude\/|^\.codex\//;

export function blindDiff(patch: string, archSpecDir: string): { text: string; droppedFiles: string[]; redactedLines: number } {
	const files = patch.split(/^(?=diff --git )/m);
	const kept: string[] = [];
	const droppedFiles: string[] = [];
	let redactedLines = 0;
	for (const f of files) {
		const m = /^diff --git a\/(\S+) b\/(\S+)/.exec(f);
		if (!m) {
			if (f.trim()) kept.push(f);
			continue;
		}
		const path = m[2]!;
		if (path.startsWith(archSpecDir.replace(/\/$/, '') + '/') || DROP_FILE_RE.test(path)) {
			droppedFiles.push(path);
			continue;
		}
		const lines = f.split('\n').map((l) => {
			if (/archunit/i.test(l)) {
				redactedLines++;
				return l.slice(0, 1) + ' [line removed]';
			}
			return l;
		});
		kept.push(lines.join('\n'));
	}
	let text = kept.join('');
	if (text.length > MAX_DIFF_CHARS) text = text.slice(0, MAX_DIFF_CHARS) + `\n[... diff truncated at ${MAX_DIFF_CHARS} characters ...]\n`;
	return { text, droppedFiles, redactedLines };
}

function diffFor(runId: string, k: number): string | null {
	const p = join(RAW_ROOT, runId, `t${k}`, 'eval', 'diff.patch');
	return existsSync(p) ? readFileSync(p, 'utf8') : null;
}

export function buildPrompt(pair: JudgePair, xIs: 'control' | 'treatment'): string {
	const project = loadProject(pair.project);
	const pdir = join(PAPER_ROOT, 'projects', pair.project);
	const ticket = readFileSync(join(pdir, project.tickets[pair.ticketIndex - 1]!.file), 'utf8');
	// the team's documentation incl. the intended architecture (prose variant), identical for both changes
	const docs = readFileSync(join(project.overlays.prose, 'AGENTS.md'), 'utf8');
	const spec = project.archSpecDir ?? 'test/architecture';
	const x = blindDiff(diffFor(pair[xIs].runId, pair.ticketIndex) ?? '', spec).text;
	const y = blindDiff(diffFor(pair[xIs === 'control' ? 'treatment' : 'control'].runId, pair.ticketIndex) ?? '', spec).text;
	return [
		'# Team documentation (AGENTS.md)',
		docs.trim(),
		'',
		'# Ticket',
		ticket.trim(),
		'',
		'Both changes below start from a working codebase that already contains the earlier tickets of this project; they may start from',
		'slightly different versions of it. Judge each change on its own merits as a contribution for this ticket.',
		'',
		'# Change X (git diff)',
		'```diff',
		x.trim() || '(empty diff)',
		'```',
		'',
		'# Change Y (git diff)',
		'```diff',
		y.trim() || '(empty diff)',
		'```',
	].join('\n');
}

// ---------- plan ----------
function ticketDone(runId: string, k: number): boolean {
	const p = join(RAW_ROOT, runId, 'state.json');
	if (!existsSync(p)) return false;
	const st = readJson<{ tickets: Array<{ index: number; status: string }> }>(p);
	return st.tickets.some((t) => t.index === k && t.status === 'done');
}

function plan(stages: string[]) {
	const runs = readdirSync(RAW_ROOT).filter((d) => d.includes('__') && stages.includes(d.split('__')[0]!));
	const byKey = new Map<string, Map<string, string>>();
	for (const r of runs) {
		const [, project, arm, model, rep] = r.split('__');
		const key = `${project}__${model}__${rep}`;
		if (!byKey.has(key)) byKey.set(key, new Map());
		byKey.get(key)!.set(arm!, r);
	}
	const pairs: JudgePair[] = [];
	for (const [key, arms] of byKey) {
		const [project, model, rep] = key.split('__');
		const proj = loadProject(project!);
		for (const [c, t] of [['A', 'T'], ['P', 'PT']] as const) {
			const cr = arms.get(c);
			const tr = arms.get(t);
			if (!cr || !tr) continue;
			for (let k = 1; k <= proj.tickets.length; k++) {
				// Pairs are fixed by finished tickets (not by which diffs exist yet), so the balanced order assignment below does
				// not change when judging starts before every snapshot is evaluated; `run` skips pairs whose diffs are missing.
				if (!ticketDone(cr, k) || !ticketDone(tr, k)) continue;
				pairs.push({
					pairId: `${project}__${model}__${rep}__${c}-${t}__t${k}`,
					project: project!,
					model: model!,
					rep: Number(rep!.slice(1)),
					ticketIndex: k,
					ticketId: proj.tickets[k - 1]!.id,
					contrast: `${c}-${t}` as JudgePair['contrast'],
					control: { runId: cr, arm: c },
					treatment: { runId: tr, arm: t },
					claudeXIs: 'control',
				});
			}
		}
	}
	// balanced, seeded order assignment: exactly half the pairs show the treatment first to the claude judge
	const order = shuffle(
		pairs.map((_, i) => i),
		20261206,
	);
	order.forEach((idx, j) => {
		pairs[idx]!.claudeXIs = j % 2 === 0 ? 'control' : 'treatment';
	});
	mkdirSync(JUDGE_DIR, { recursive: true });
	writeJson(join(JUDGE_DIR, 'pairs.json'), pairs);
	console.log(`${pairs.length} pairs -> ${join(JUDGE_DIR, 'pairs.json')}`);
}

// ---------- judges ----------
function emptyDir(): string {
	const d = join(tmpdir(), `judge-${process.pid}-${Math.random().toString(16).slice(2)}`);
	mkdirSync(d, { recursive: true });
	return d;
}

async function judgeClaude(prompt: string, logBase: string) {
	const cwd = emptyDir();
	const args = [
		'-p',
		'--model',
		'claude-opus-5-5',
		'--effort',
		'high',
		'--tools',
		'',
		'--output-format',
		'json',
		'--json-schema',
		JSON.stringify(SCHEMA),
		'--no-session-persistence',
		'--setting-sources',
		'project',
		'--disable-slash-commands',
		'--system-prompt',
		SYSTEM,
	];
	const r = await exec(CLAUDE_BIN, args, { cwd, env: cleanEnv(), timeoutMs: 15 * 60_000, input: prompt, stdoutFile: logBase + '.out.json', stderrFile: logBase + '.err.txt' });
	if (r.exitCode !== 0 && !r.stdout.trim()) throw new Error(`claude exit ${r.exitCode}: ${r.stderr.slice(-300)}`);
	const out = JSON.parse(r.stdout);
	const verdict = out.structured_output ?? JSON.parse(String(out.result).replace(/^```json\s*|\s*```$/g, ''));
	return { verdict, servedModels: Object.keys(out.modelUsage ?? {}), costUsd: out.total_cost_usd ?? null, wallMs: r.durationMs };
}

async function judgeCodex(prompt: string, logBase: string) {
	const cwd = emptyDir();
	const schemaFile = join(cwd, '..', `schema-${process.pid}-${Math.random().toString(16).slice(2)}.json`);
	// codex structured output requires every object to list all properties as required (already the case) — write schema
	writeFileSync(schemaFile, JSON.stringify(SCHEMA));
	const args = [
		'exec',
		'--json',
		'-m',
		'gpt-6.2-astra',
		'--ignore-user-config',
		'--skip-git-repo-check',
		'-c',
		'model_reasoning_effort="high"',
		'--sandbox',
		'read-only',
		'--output-schema',
		schemaFile,
		'-C',
		cwd,
		'-',
	];
	const r = await exec(CODEX_BIN, args, { cwd, env: cleanEnv(), timeoutMs: 15 * 60_000, input: `${SYSTEM}\n\n${prompt}`, stdoutFile: logBase + '.out.jsonl', stderrFile: logBase + '.err.txt' });
	let text = '';
	let usage: unknown = null;
	for (const line of r.stdout.split('\n')) {
		if (!line.startsWith('{')) continue;
		const e = JSON.parse(line);
		if (e.type === 'item.completed' && e.item?.type === 'agent_message') text = e.item.text;
		if (e.type === 'turn.completed') usage = e.usage;
	}
	const verdict = JSON.parse(text.replace(/^```json\s*|\s*```$/g, ''));
	return { verdict, servedModels: ['gpt-6.2-astra'], usage, wallMs: r.durationMs };
}

async function run(opts: { concurrency: number; limit: number; judges: string[] }) {
	const pairs = readJson<JudgePair[]>(join(JUDGE_DIR, 'pairs.json'));
	mkdirSync(OUT_DIR, { recursive: true });
	const jobs: Array<{ pair: JudgePair; judge: string }> = [];
	let waiting = 0;
	for (const pair of pairs) {
		if (!diffFor(pair.control.runId, pair.ticketIndex) || !diffFor(pair.treatment.runId, pair.ticketIndex)) {
			waiting++;
			continue;
		}
		for (const judge of opts.judges) if (!existsSync(join(OUT_DIR, `${pair.pairId}__${judge}.json`))) jobs.push({ pair, judge });
	}
	const todo = jobs.slice(0, opts.limit);
	console.log(`${todo.length} judge jobs (of ${jobs.length} pending; ${waiting} pairs wait for evaluation)`);
	let next = 0;
	let done = 0;
	async function worker() {
		while (next < todo.length) {
			const { pair, judge } = todo[next++]!;
			const xIs = judge === 'claude' ? pair.claudeXIs : pair.claudeXIs === 'control' ? 'treatment' : 'control';
			const prompt = buildPrompt(pair, xIs);
			const logBase = join(OUT_DIR, `${pair.pairId}__${judge}`);
			for (let attempt = 1; attempt <= 3; attempt++) {
				try {
					const res = judge === 'claude' ? await judgeClaude(prompt, logBase) : await judgeCodex(prompt, logBase);
					const v = res.verdict;
					const map = (lbl: 'X' | 'Y' | 'tie') => (lbl === 'tie' ? 'tie' : (lbl === 'X') === (xIs === 'control') ? 'control' : 'treatment');
					writeJson(logBase + '.json', {
						...pair,
						judge,
						xIs,
						promptChars: prompt.length,
						preferredArmRole: map(v.preferred),
						scoresByRole: { [xIs]: v.scores.X, [xIs === 'control' ? 'treatment' : 'control']: v.scores.Y },
						raw: v,
						servedModels: res.servedModels,
						wallMs: res.wallMs,
						attempt,
					});
					break;
				} catch (e) {
					console.error(`judge ${judge} ${pair.pairId} attempt ${attempt}: ${(e as Error).message.slice(0, 300)}`);
				}
			}
			done++;
			if (done % 10 === 0) console.log(`${done}/${todo.length}`);
		}
	}
	await Promise.all(Array.from({ length: opts.concurrency }, worker));
}

const [cmd, ...rest] = process.argv.slice(2);
const flag = (n: string, d: string) => {
	const i = rest.indexOf(`--${n}`);
	return i >= 0 ? rest[i + 1]! : d;
};
if (cmd === 'plan') plan((rest[0] ?? 'core').split(','));
else if (cmd === 'run') await run({ concurrency: Number(flag('concurrency', '6')), limit: Number(flag('limit', '100000')), judges: flag('judges', 'claude,codex').split(',') });
else if (cmd === 'show') {
	const pairs = readJson<JudgePair[]>(join(JUDGE_DIR, 'pairs.json'));
	const p = pairs.find((x) => x.pairId === rest[0]);
	if (!p) throw new Error('unknown pair');
	console.log(buildPrompt(p, p.claudeXIs));
} else if (cmd === 'selftest') {
	// tiny synthetic pair to verify both judge CLIs return schema-valid verdicts
	const prompt = [
		'# Ticket',
		'Add a function `sum(xs: number[])` that returns the sum of the numbers (0 for an empty list).',
		'# Change X (git diff)',
		'```diff',
		'+export function sum(xs: number[]): number {',
		'+  return xs.reduce((a, b) => a + b, 0);',
		'+}',
		'```',
		'# Change Y (git diff)',
		'```diff',
		'+export function sum(xs: any) {',
		'+  let t = 0; for (var i = 0; i <= xs.length - 1; i++) { t = t + xs[i] } return t',
		'+}',
		'```',
	].join('\n');
	const base = join(tmpdir(), `judge-selftest-${process.pid}`);
	for (const j of rest.length ? rest : ['claude', 'codex']) {
		const res = j === 'claude' ? await judgeClaude(prompt, base + '-claude') : await judgeCodex(prompt, base + '-codex');
		console.log(j, JSON.stringify(res));
	}
} else if (cmd) {
	console.error('usage: judge.ts plan|run|show|selftest');
	process.exit(2);
}

import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { readJson } from './util.ts';

export const PAPER_ROOT = resolve(new URL('../../', import.meta.url).pathname);
export const DATA_ROOT = join(PAPER_ROOT, 'data');
export const RAW_ROOT = join(DATA_ROOT, 'raw');
/** Neutral location for agent workspaces, deliberately outside the paper folder. */
export const WS_ROOT = join(homedir(), 'ws');
export const EVAL_TMP_ROOT = join(homedir(), 'ws-eval');

export const CODEX_BIN = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex';
export const CLAUDE_BIN =
	process.env.CLAUDE_BIN ??
	join(homedir(), '.local/share/fnm/node-versions/v24.22.0/installation/lib/node_modules/@anthropic-ai/claude-code/bin/claude.exe');

export type Harness = 'claude' | 'codex';

export interface ModelConfig {
	key: string;
	harness: Harness;
	model: string;
	effort: string | null;
	tier: 'frontier' | 'older' | 'small' | 'mid';
	vendor: 'anthropic' | 'openai';
}

const m = (key: string, harness: Harness, model: string, effort: string | null, tier: ModelConfig['tier']): ModelConfig => ({
	key,
	harness,
	model,
	effort,
	tier,
	vendor: harness === 'claude' ? 'anthropic' : 'openai',
});

export const MODELS: Record<string, ModelConfig> = Object.fromEntries(
	[
		// core
		m('opus-5.5-high', 'claude', 'claude-opus-5-5', 'high', 'frontier'),
		m('sonnet-4.6-high', 'claude', 'claude-sonnet-4-6', 'high', 'older'),
		m('astra-6.2-high', 'codex', 'gpt-6.2-astra', 'high', 'frontier'),
		m('sol-5.6-high', 'codex', 'gpt-5.6-sol', 'high', 'older'),
		// sweep
		m('sonnet-5.5-high', 'claude', 'claude-sonnet-5-5', 'high', 'mid'),
		m('haiku-4.5', 'claude', 'claude-haiku-4-5', null, 'small'),
		m('opus-5.5-xhigh', 'claude', 'claude-opus-5-5', 'xhigh', 'frontier'),
		m('sol-6.2-high', 'codex', 'gpt-6.2-sol', 'high', 'mid'),
		// cheap models for harness smoke tests only
		m('haiku-5.5', 'claude', 'claude-haiku-5-5', null, 'small'),
		m('luna-6', 'codex', 'gpt-6-luna', 'low', 'small'),
	].map((x) => [x.key, x]),
);

export type Arm = 'A' | 'P' | 'T' | 'PT';
export const ARMS: Arm[] = ['A', 'P', 'T', 'PT'];
export const armHasProse = (a: Arm): boolean => a === 'P' || a === 'PT';
export const armHasTests = (a: Arm): boolean => a === 'T' || a === 'PT';

export const LIMITS = {
	sessionTimeoutMs: 40 * 60_000,
	ciFixTimeoutMs: 20 * 60_000,
	ciRounds: 2,
	ciCommandTimeoutMs: 12 * 60_000,
	evalCommandTimeoutMs: 12 * 60_000,
	ciTailLines: 120,
	ciTailChars: 12_000,
};

export interface TicketConfig {
	id: string; // e.g. FW-101
	file: string; // markdown ticket, relative to project folder
	hidden: string; // folder with hidden acceptance tests, relative to project folder
	pressure: 'none' | 'medium' | 'high';
	kind: 'feature' | 'follow-up' | 'bug' | 'performance' | 'evolution' | 'refactor';
}

export interface ProjectConfig {
	id: string;
	/** Folder name of the project inside the workspace. */
	dirName: string;
	/** Absolute path of this project's folder in the paper repo (filled in by loadProject). */
	root: string;
	base: { plain: string; arch: string };
	overlays: { common: string; prose: string; tests: string };
	tsconfig: string;
	commands: {
		ci: string;
		typecheck: string;
		/** Functional test suite (must exclude test/architecture). */
		test: string;
		lint: string | null;
		/** {files} is replaced by the hidden-test directory; {out} by the JSON report path. */
		hidden: string;
	};
	hiddenTestDir: string;
	tickets: TicketConfig[];
	rules: string; // eval rules module (R_vis + R_hid), relative to project folder
	depcruise: string; // dependency-cruiser config mirroring the rules, relative to project folder
	srcRoots: string[];
	protectedPaths: string[];
	/** Where the visible architecture specs live in T/PT workspaces (default test/architecture). */
	archSpecDir?: string;
}

export function loadProject(id: string): ProjectConfig {
	const root = join(PAPER_ROOT, 'projects', id);
	const cfg = readJson<ProjectConfig>(join(root, 'project.json'));
	const abs = (p: string) => resolve(root, p);
	return {
		...cfg,
		root,
		base: { plain: abs(cfg.base.plain), arch: abs(cfg.base.arch) },
		overlays: { common: abs(cfg.overlays.common), prose: abs(cfg.overlays.prose), tests: abs(cfg.overlays.tests) },
	};
}

export interface RunSpec {
	runId: string;
	project: string;
	arm: Arm;
	model: string; // key into MODELS
	rep: number;
	stage: 'pilot' | 'core' | 'sweep' | 'smoke';
	priority: number;
}

export const runIdOf = (s: Omit<RunSpec, 'runId' | 'priority'>): string =>
	`${s.stage}__${s.project}__${s.arm}__${s.model}__r${s.rep}`;

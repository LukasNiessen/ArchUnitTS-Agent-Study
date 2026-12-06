import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { WS_ROOT, armHasProse, armHasTests, type Arm, type ProjectConfig } from './config.ts';
import { ensureDir, sh } from './util.ts';

const GIT_ENV_IDENTITY = 'git -c user.name="Dev" -c user.email="dev@example.com" -c commit.gpgsign=false';

export function git(dir: string, args: string): Promise<{ code: number | null; out: string }> {
	return sh(`${GIT_ENV_IDENTITY} ${args}`, { cwd: dir, timeoutMs: 120_000 }).then((r) => ({
		code: r.exitCode,
		out: (r.stdout + r.stderr).trim(),
	}));
}

/** Copy an overlay tree onto the workspace (files replace files). */
function applyOverlay(src: string, dest: string): string[] {
	if (!existsSync(src)) return [];
	const applied: string[] = [];
	const walk = (d: string) => {
		for (const name of readdirSync(d)) {
			const p = join(d, name);
			if (statSync(p).isDirectory()) walk(p);
			else {
				const rel = relative(src, p);
				cpSync(p, join(dest, rel), { force: true });
				applied.push(rel);
			}
		}
	};
	walk(src);
	return applied;
}

export interface Workspace {
	dir: string;
	hex: string;
	overlayFiles: string[];
}

/**
 * Create an isolated workspace: APFS clone of the prepared base (incl. node_modules), arm overlays,
 * a fresh git repository with a single initial commit tagged t0.
 */
export async function createWorkspace(project: ProjectConfig, arm: Arm): Promise<Workspace> {
	const hex = randomBytes(6).toString('hex');
	const parent = ensureDir(join(WS_ROOT, hex));
	const dir = join(parent, project.dirName);
	const base = armHasTests(arm) ? project.base.arch : project.base.plain;
	// cp -c = clonefile on APFS: near-instant, copy-on-write
	const cp = await sh(`cp -c -R "${base}" "${dir}"`, { cwd: parent, timeoutMs: 600_000 });
	if (cp.exitCode !== 0) throw new Error(`clone failed: ${cp.stderr}`);
	const overlayFiles = [
		...applyOverlay(project.overlays.common, dir),
		...(armHasProse(arm) ? applyOverlay(project.overlays.prose, dir) : []),
		...(armHasTests(arm) ? applyOverlay(project.overlays.tests, dir) : []),
	];
	await git(dir, 'init -q -b main');
	// Keep dependencies and build/test caches out of snapshots and diffs regardless of the project's own .gitignore.
	// .git/info/exclude is not part of the working tree, so it is invisible to the agent and identical across arms.
	writeFileSync(
		join(dir, '.git', 'info', 'exclude'),
		['node_modules/', 'dist/', 'coverage/', '.vite/', '.vitest/', '.turbo/', '*.tsbuildinfo', '.DS_Store', ''].join('\n'),
	);
	await git(dir, 'add -A');
	await git(dir, 'commit -q -m "Initial commit"');
	await git(dir, 'tag t0');
	return { dir, hex, overlayFiles };
}

/** Reset the workspace to a tag, removing untracked files but keeping ignored ones (node_modules). */
export async function resetTo(dir: string, tag: string): Promise<void> {
	await git(dir, `reset -q --hard ${tag}`);
	await git(dir, 'clean -q -fd');
}

/** Commit whatever the agent left (the runner, not the agent, defines ticket boundaries). */
export async function snapshot(dir: string, tag: string, message: string): Promise<string> {
	await git(dir, 'add -A');
	await git(dir, `commit -q --allow-empty --no-verify -m "${message.replace(/"/g, "'")}"`);
	await git(dir, `tag -f ${tag}`);
	const r = await git(dir, 'rev-parse HEAD');
	return r.out;
}

/** APFS-clone the workspace for off-path evaluation, checked out at a tag. */
export async function cloneForEval(dir: string, dest: string, tag: string): Promise<void> {
	ensureDir(join(dest, '..'));
	const r = await sh(`cp -c -R "${dir}" "${dest}"`, { cwd: WS_ROOT, timeoutMs: 600_000 });
	if (r.exitCode !== 0) throw new Error(`eval clone failed: ${r.stderr}`);
	await resetTo(dest, tag);
}

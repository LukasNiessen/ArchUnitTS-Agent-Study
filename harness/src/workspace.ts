import { createHash, randomBytes } from 'node:crypto';
import { cpSync, existsSync, readdirSync, readFileSync, renameSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { WS_ROOT, armHasProse, armHasTests, type Arm, type ProjectConfig } from './config.ts';
import { ensureDir, log, sh } from './util.ts';

const GIT_ENV_IDENTITY = 'git -c user.name="Dev" -c user.email="dev@example.com" -c commit.gpgsign=false';

/**
 * Disk images backing the workspaces. Endpoint-security software on the study machine inspects every file creation on
 * the system volume, which caps APFS clones at ~250 files/s (a 26k-file workspace took minutes). Each workspace is
 * therefore an APFS volume inside its own sparse disk image: the image is a copy-on-write clone (`cp -c`) of a per-base
 * image (one file, instant) mounted at the workspace path. Agents see an ordinary directory at ~/ws/<hex>/<project>.
 */
export const IMG_ROOT = join(homedir(), 'ws-img');
const IMG_BASE_ROOT = join(IMG_ROOT, 'base');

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
	/** Sparse disk image holding the workspace volume (absent for legacy plain-directory workspaces). */
	image?: string;
}

/** Cheap fingerprint of a prepared base: every file outside node_modules (path, size, mtime) + node_modules dir mtimes. */
async function baseFingerprint(baseDir: string): Promise<string> {
	const r = await sh(
		`find . -name node_modules -prune -exec stat -f '%N %m' {} + -o -type f -exec stat -f '%N %z %m' {} + | LC_ALL=C sort`,
		{ cwd: baseDir, timeoutMs: 300_000 },
	);
	if (r.exitCode !== 0) throw new Error(`fingerprint failed for ${baseDir}: ${r.stderr}`);
	return createHash('sha256').update(r.stdout).digest('hex');
}

function isMountPoint(p: string): boolean {
	return existsSync(p) && statSync(p).dev !== statSync(dirname(p)).dev;
}

async function attach(image: string, mountPoint: string): Promise<void> {
	ensureDir(mountPoint);
	if (isMountPoint(mountPoint)) return;
	const r = await sh(`hdiutil attach -nobrowse -noverify -noautofsck -mountpoint "${mountPoint}" "${image}"`, {
		cwd: IMG_ROOT,
		timeoutMs: 300_000,
	});
	if (r.exitCode !== 0 || !isMountPoint(mountPoint)) throw new Error(`attach failed (${image}): ${r.stderr.trim()}`);
}

async function detach(mountPoint: string): Promise<void> {
	if (!isMountPoint(mountPoint)) return;
	for (const force of [false, false, true]) {
		const r = await sh(`hdiutil detach ${force ? '-force ' : ''}"${mountPoint}" -quiet`, { cwd: IMG_ROOT, timeoutMs: 300_000 });
		if (r.exitCode === 0 && !isMountPoint(mountPoint)) return;
		await new Promise((res) => setTimeout(res, 3000));
	}
	throw new Error(`detach failed: ${mountPoint}`);
}

const building = new Map<string, Promise<string>>();

/**
 * Return the disk image for a prepared base directory, (re)building it when the base changed. The image holds the base
 * under <dirName>/ at its root; Spotlight indexing is disabled on the volume.
 */
export function ensureBaseImage(baseDir: string, dirName: string): Promise<string> {
	const key = createHash('sha1').update(baseDir).digest('hex').slice(0, 10);
	const label = `${basename(dirname(dirname(baseDir)))}-${basename(baseDir)}-${key}`;
	const pending = building.get(label);
	if (pending) return pending;
	const p = (async () => {
		ensureDir(IMG_BASE_ROOT);
		const image = join(IMG_BASE_ROOT, `${label}.sparseimage`);
		const stampFile = join(IMG_BASE_ROOT, `${label}.stamp`);
		const fp = await baseFingerprint(baseDir);
		if (existsSync(image) && existsSync(stampFile) && readFileSync(stampFile, 'utf8').trim() === fp) return image;
		const t0 = Date.now();
		const tmp = join(IMG_BASE_ROOT, `${label}.building-${randomBytes(3).toString('hex')}`);
		const c = await sh(`hdiutil create -size 80g -type SPARSE -fs APFS -volname ws -quiet "${tmp}"`, {
			cwd: IMG_BASE_ROOT,
			timeoutMs: 300_000,
		});
		if (c.exitCode !== 0) throw new Error(`hdiutil create failed: ${c.stderr}`);
		const mnt = join(IMG_ROOT, `mnt-build-${label}`);
		await attach(`${tmp}.sparseimage`, mnt);
		try {
			writeFileSync(join(mnt, '.metadata_never_index'), '');
			const d = await sh(`ditto "${baseDir}" "${join(mnt, dirName)}"`, { cwd: mnt, timeoutMs: 3_600_000 });
			if (d.exitCode !== 0) throw new Error(`ditto failed: ${d.stderr}`);
		} finally {
			await detach(mnt);
			try { rmdirSync(mnt); } catch {}
		}
		renameSync(`${tmp}.sparseimage`, image);
		writeFileSync(stampFile, fp + '\n');
		log(`base image ${label} built in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
		return image;
	})();
	building.set(label, p);
	p.finally(() => building.delete(label)).catch(() => {});
	return p;
}

/**
 * Create an isolated workspace: a copy-on-write clone of the prepared base image mounted at ~/ws/<hex>, arm overlays,
 * a fresh git repository with a single initial commit tagged t0.
 */
export async function createWorkspace(project: ProjectConfig, arm: Arm): Promise<Workspace> {
	const baseDir = armHasTests(arm) ? project.base.arch : project.base.plain;
	const baseImage = await ensureBaseImage(baseDir, project.dirName);
	const hex = randomBytes(6).toString('hex');
	const image = join(IMG_ROOT, `${hex}.sparseimage`);
	const cp = await sh(`cp -c "${baseImage}" "${image}"`, { cwd: IMG_ROOT, timeoutMs: 600_000 });
	if (cp.exitCode !== 0) throw new Error(`image clone failed: ${cp.stderr}`);
	const parent = join(WS_ROOT, hex);
	await attach(image, parent);
	const dir = join(parent, project.dirName);
	if (!existsSync(dir)) throw new Error(`workspace image ${image} has no ${project.dirName}/`);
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
	return { dir, hex, overlayFiles, image };
}

/** Make sure an image-backed workspace is mounted (after a detach or a reboot). Returns false if it cannot exist. */
export async function ensureMounted(ws: Workspace | null | undefined): Promise<boolean> {
	if (!ws) return false;
	if (ws.image) {
		if (!existsSync(ws.image)) return false;
		await attach(ws.image, dirname(ws.dir));
	}
	return existsSync(ws.dir);
}

/** Unmount an image-backed workspace (the image file is kept for re-evaluation). */
export async function releaseWorkspace(ws: Workspace | null | undefined): Promise<void> {
	if (ws?.image) await detach(dirname(ws.dir));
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

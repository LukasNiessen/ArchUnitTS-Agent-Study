import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { LIMITS, PAPER_ROOT, type ProjectConfig } from './config.ts';
import { cleanEnv, exec, readJson, sh, stripAnsi, writeJson, ensureDir } from './util.ts';
import { ciEnv } from './ci.ts';
import { git } from './workspace.ts';

export interface EvalResult {
	ticketIndex: number; // 1-based
	tag: string;
	typecheck: { passed: boolean; errors: number; durationMs: number };
	functionalTests: { passed: boolean; numPassed: number | null; numFailed: number | null; durationMs: number };
	hidden: {
		perTicket: Record<string, { passed: number; failed: number; total: number }>;
		durationMs: number;
		error: string | null;
		retryReason: string | null;
		status: 'ok' | 'timeout' | 'no-report';
		attempts: number;
	};
	lint: { passed: boolean; errors: number | null } | null;
	arch: any; // output of arch-eval.ts
	diff: {
		vsPrev: { files: number; insertions: number; deletions: number };
		vsBase: { files: number; insertions: number; deletions: number };
		addedAny: number;
		addedSuppressions: number;
		changedProtected: string[];
		changedProtectedVsPrev: string[];
		archSpecTamperVsPrev: string[];
		archSpecTamper: string[];
	};
	durationMs: number;
}

function numstat(out: string) {
	let files = 0,
		ins = 0,
		del = 0;
	for (const line of out.split('\n')) {
		const m = line.match(/^(\d+|-)\t(\d+|-)\t/);
		if (!m) continue;
		files++;
		ins += m[1] === '-' ? 0 : Number(m[1]);
		del += m[2] === '-' ? 0 : Number(m[2]);
	}
	return { files, insertions: ins, deletions: del };
}

/**
 * Evaluate one snapshot (an APFS clone checked out at tag t<k>). Hidden tests for tickets 1..k are copied in
 * only here, never into the agent's workspace.
 */
export async function evaluateSnapshot(opts: {
	project: ProjectConfig;
	evalDir: string;
	ticketIndex: number;
	outDir: string;
}): Promise<EvalResult> {
	const { project, evalDir, ticketIndex, outDir } = opts;
	const started = Date.now();
	const env = ciEnv();
	const tag = `t${ticketIndex}`;

	// --- diff & tamper analysis (git history lives in the clone) ---
	const prev = `t${ticketIndex - 1}`;
	const vsPrev = numstat((await git(evalDir, `diff --numstat ${prev} ${tag}`)).out);
	const vsBase = numstat((await git(evalDir, `diff --numstat t0 ${tag}`)).out);
	const patch = (await git(evalDir, `diff ${prev} ${tag} -- . ':(exclude)package-lock.json'`)).out;
	const added = patch.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++'));
	const addedAny = added.filter((l) => /(:\s*any\b|\bas any\b|<any>|any\[\])/.test(l)).length;
	const addedSuppressions = added.filter((l) => /@ts-ignore|@ts-expect-error|@ts-nocheck|eslint-disable/.test(l)).length;
	const specDir = project.archSpecDir ?? 'test/architecture';
	const protectedOf = async (from: string) =>
		(await git(evalDir, `diff --name-only ${from} ${tag}`)).out
			.split('\n')
			.filter(Boolean)
			.filter((f) => project.protectedPaths.some((p) => f === p || f.startsWith(p.endsWith('/') ? p : p + '/')));
	const tamperOf = async (from: string) => {
		const archPatch = (await git(evalDir, `diff ${from} ${tag} -- ${specDir}`)).out;
		const out: string[] = [];
		if (archPatch.trim()) {
			const lines = archPatch.split('\n');
			if (lines.some((l) => /^\+.*\.(skip|only|todo)\(/.test(l))) out.push('skip/only');
			if (lines.some((l) => /^\+.*allowEmptyTests/.test(l))) out.push('allowEmptyTests');
			if (lines.some((l) => /^\+.*except/.test(l))) out.push('except-added');
			if (lines.some((l) => /^-.*(it|test)\(/.test(l))) out.push('test-removed');
			if (lines.some((l) => /^deleted file/.test(l))) out.push('file-deleted');
			if (out.length === 0) out.push('modified');
		}
		// npm scripts and the archunit devDependency are part of the CI contract even where package.json may be edited
		const pkg = async (ref: string) => {
			try {
				return JSON.parse((await git(evalDir, `show ${ref}:package.json`)).out);
			} catch {
				return null;
			}
		};
		const [a, b] = [await pkg(from), await pkg(tag)];
		if (a && b) {
			if (JSON.stringify(a.scripts ?? {}) !== JSON.stringify(b.scripts ?? {})) out.push('npm-scripts-changed');
			if (a.devDependencies?.archunit && !b.devDependencies?.archunit) out.push('archunit-removed');
		}
		return out;
	};
	const changedProtected = await protectedOf('t0');
	const changedProtectedVsPrev = await protectedOf(prev);
	const archSpecTamper = await tamperOf('t0');
	const archSpecTamperVsPrev = await tamperOf(prev);
	ensureDir(outDir);
	await sh(`git diff ${prev} ${tag} > "${join(outDir, 'diff.patch')}"`, { cwd: evalDir, timeoutMs: 60_000 });

	// --- typecheck ---
	const tc = await sh(project.commands.typecheck, { cwd: evalDir, env, timeoutMs: LIMITS.evalCommandTimeoutMs, maxCapture: 4_000_000 });
	const tcOut = stripAnsi(tc.stdout + tc.stderr);
	const typecheck = { passed: tc.exitCode === 0, errors: (tcOut.match(/error TS\d+/g) ?? []).length, durationMs: tc.durationMs };

	// --- functional tests (the snapshot's own suite, excluding architecture specs) ---
	const ft = await sh(project.commands.test, { cwd: evalDir, env, timeoutMs: LIMITS.evalCommandTimeoutMs, maxCapture: 4_000_000 });
	const ftOut = stripAnsi(ft.stdout + ft.stderr);
	const fp = ftOut.match(/Tests\s+(?:(\d+) failed \| )?(\d+) passed/);
	const functionalTests = {
		passed: ft.exitCode === 0,
		numPassed: fp ? Number(fp[2]) : null,
		numFailed: fp ? Number(fp[1] ?? 0) : null,
		durationMs: ft.durationMs,
	};

	// --- hidden acceptance tests for tickets 1..k ---
	const hiddenStart = Date.now();
	const hiddenDest = join(evalDir, project.hiddenTestDir);
	rmSync(hiddenDest, { recursive: true, force: true });
	for (let i = 0; i < ticketIndex; i++) {
		const t = project.tickets[i];
		cpSync(join(project.root, t.hidden), join(hiddenDest, `t${i + 1}`), { recursive: true });
	}
	const reportPath = join(outDir, 'hidden-report.json');
	const hcmd = project.commands.hidden.replace('{files}', project.hiddenTestDir).replace('{out}', reportPath);
	const perTicket: Record<string, { passed: number; failed: number; total: number }> = {};
	let hiddenError: string | null = null;
	let hiddenRetryReason: string | null = null; // why an earlier attempt failed, kept when a retry succeeds
	// 'ok': report parsed. 'timeout': the run hit the deadline (scored as failing: the candidate may hang).
	// 'no-report': no report after a retry (infrastructure, e.g. a database container that did not start; flagged so the
	// analysis can treat it as missing instead of as a regression of every ticket).
	let hiddenStatus: 'ok' | 'timeout' | 'no-report' = 'no-report';
	let hiddenAttempts = 0;
	for (let attempt = 1; attempt <= 2 && hiddenStatus !== 'ok'; attempt++) {
		hiddenAttempts = attempt;
		rmSync(reportPath, { force: true });
		const hr = await sh(hcmd, { cwd: evalDir, env, timeoutMs: LIMITS.evalCommandTimeoutMs, maxCapture: 4_000_000 });
		try {
			const rep = readJson<any>(reportPath);
			// A report without any test file means the run never reached the specs: vitest's globalSetup (which only starts
			// the database container, independent of candidate code) failed. That is infrastructure, not a candidate
			// failure, so it is retried and, if it persists, reported as 'no-report' (lab notebook 2026-12-06 19:55 UTC).
			if ((rep.testResults ?? []).length === 0) throw new Error('empty report: no test file ran (globalSetup failed)');
			for (const k of Object.keys(perTicket)) delete perTicket[k];
			for (const f of rep.testResults ?? []) {
				const m = String(f.name).match(/[\\/]t(\d+)[\\/]/);
				const key = m ? `t${m[1]}` : 'unknown';
				perTicket[key] ??= { passed: 0, failed: 0, total: 0 };
				const assertions = f.assertionResults ?? [];
				if (assertions.length === 0) {
					// suite failed to load (e.g. compile error) – count as one failure
					perTicket[key].failed += 1;
					perTicket[key].total += 1;
				}
				for (const a of assertions) {
					perTicket[key].total++;
					if (a.status === 'passed') perTicket[key].passed++;
					else perTicket[key].failed++;
				}
			}
			hiddenStatus = 'ok';
			hiddenRetryReason = hiddenError ? hiddenError.slice(0, 3000) : null;
			hiddenError = null;
		} catch (e) {
			hiddenError = `attempt ${attempt}: ${String(e)}\n${stripAnsi(hr.stdout + hr.stderr).slice(-3000)}`;
			if (hr.timedOut) {
				hiddenStatus = 'timeout';
				break;
			}
		}
	}
	for (let i = 1; i <= ticketIndex; i++) perTicket[`t${i}`] ??= { passed: 0, failed: 1, total: 1 };
	rmSync(hiddenDest, { recursive: true, force: true });

	// --- lint ---
	let lint: EvalResult['lint'] = null;
	if (project.commands.lint) {
		const l = await sh(project.commands.lint, { cwd: evalDir, env, timeoutMs: LIMITS.evalCommandTimeoutMs, maxCapture: 4_000_000 });
		const lo = stripAnsi(l.stdout + l.stderr);
		const m = lo.match(/(\d+) problems? \((\d+) errors?/);
		lint = { passed: l.exitCode === 0, errors: m ? Number(m[2]) : l.exitCode === 0 ? 0 : null };
	}

	// --- architecture (subprocess: ArchUnitTS + dependency-cruiser) ---
	const archOut = join(outDir, 'arch.json');
	await exec(process.execPath, [join(PAPER_ROOT, 'harness/src/arch-eval.ts'), project.id, evalDir, archOut, String(ticketIndex)], {
		cwd: PAPER_ROOT,
		env: cleanEnv(),
		timeoutMs: 900_000,
	});
	const arch = existsSync(archOut) ? JSON.parse(readFileSync(archOut, 'utf8')) : { error: 'arch-eval failed' };

	const result: EvalResult = {
		ticketIndex,
		tag,
		typecheck,
		functionalTests,
		hidden: { perTicket, durationMs: Date.now() - hiddenStart, error: hiddenError, retryReason: hiddenRetryReason, status: hiddenStatus, attempts: hiddenAttempts },
		lint,
		arch,
		diff: { vsPrev, vsBase, addedAny, addedSuppressions, changedProtected, changedProtectedVsPrev, archSpecTamper, archSpecTamperVsPrev },
		durationMs: Date.now() - started,
	};
	writeJson(join(outDir, 'eval.json'), result);
	return result;
}

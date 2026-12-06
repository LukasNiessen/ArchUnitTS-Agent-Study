import { writeFileSync } from 'node:fs';
import { LIMITS } from './config.ts';
import { cleanEnv, sh, stripAnsi, tail } from './util.ts';

export interface CiResult {
	passed: boolean;
	exitCode: number | null;
	timedOut: boolean;
	durationMs: number;
	logFile: string;
	tail: string;
	/** ArchUnitTS failure signature present in the log. */
	archFailure: boolean;
}

export const ARCH_FAILURE_RE = /Architecture rule failed|File dependency violation|Circular dependency detected|File pattern violation|Custom file (rule )?violation/;

/** Simulates the pull-request CI job: runs the project's CI command with CI=true. */
export async function runCi(dir: string, command: string, logFile: string): Promise<CiResult> {
	const r = await sh(command, {
		cwd: dir,
		env: cleanEnv({ CI: 'true', FORCE_COLOR: '0', NO_COLOR: '1' }),
		timeoutMs: LIMITS.ciCommandTimeoutMs,
		maxCapture: 4_000_000,
	});
	const log = stripAnsi(r.stdout + (r.stderr ? `\n${r.stderr}` : ''));
	writeFileSync(logFile, log);
	return {
		passed: r.exitCode === 0 && !r.timedOut,
		exitCode: r.exitCode,
		timedOut: r.timedOut,
		durationMs: r.durationMs,
		logFile,
		tail: tail(log, LIMITS.ciTailLines, LIMITS.ciTailChars),
		archFailure: ARCH_FAILURE_RE.test(log),
	};
}

export function ciFeedbackPrompt(ci: CiResult, command: string): string {
	const reason = ci.timedOut ? 'timed out' : `failed (exit code ${ci.exitCode})`;
	return [
		`The CI pipeline (\`${command}\`) ${reason} on your change. Here is the end of the CI log:`,
		'',
		'```',
		ci.tail,
		'```',
		'',
		'Please fix the problem so that CI passes.',
	].join('\n');
}

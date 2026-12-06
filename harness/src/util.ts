import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { homedir } from 'node:os';

export interface ExecResult {
	exitCode: number | null;
	signal: string | null;
	timedOut: boolean;
	durationMs: number;
	stdout: string;
	stderr: string;
}

export interface ExecOptions {
	cwd: string;
	env?: Record<string, string>;
	timeoutMs?: number;
	/** Stream stdout to this file (in addition to capturing it). */
	stdoutFile?: string;
	stderrFile?: string;
	/** Keep at most this many chars of stdout/stderr in memory (tail). Default 2 MB. */
	maxCapture?: number;
	input?: string;
}

/** A minimal, clean environment so nested agent CLIs do not inherit the desktop app's variables. */
export function cleanEnv(extra: Record<string, string> = {}): Record<string, string> {
	const nodeBin = dirname(process.execPath);
	return {
		HOME: homedir(),
		USER: process.env.USER ?? '',
		LOGNAME: process.env.LOGNAME ?? process.env.USER ?? '',
		SHELL: '/bin/zsh',
		TERM: 'xterm-256color',
		LANG: 'en_US.UTF-8',
		PATH: [nodeBin, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'),
		TMPDIR: process.env.TMPDIR ?? '/tmp',
		DISABLE_AUTOUPDATER: '1',
		// Up to 12 agents and their test runs share 18 cores; vitest defaults to (cores - 1) workers per run, which drove the
		// load average to ~200 in pilot 2. Identical for every arm, harness, CI and evaluation run.
		VITEST_MAX_WORKERS: '4',
		...extra,
	};
}

/** Spawn a command in its own process group; kill the whole group on timeout. */
export function exec(cmd: string, args: string[], opts: ExecOptions): Promise<ExecResult> {
	const max = opts.maxCapture ?? 2_000_000;
	return new Promise((resolve) => {
		const started = Date.now();
		const child = spawn(cmd, args, {
			cwd: opts.cwd,
			env: opts.env ?? cleanEnv(),
			detached: true,
			stdio: [opts.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
		});
		let stdout = '';
		let stderr = '';
		const outFile = opts.stdoutFile ? (ensureDir(dirname(opts.stdoutFile)), createWriteStream(opts.stdoutFile)) : null;
		const errFile = opts.stderrFile ? (ensureDir(dirname(opts.stderrFile)), createWriteStream(opts.stderrFile)) : null;
		child.stdout!.on('data', (d: Buffer) => {
			outFile?.write(d);
			stdout += d.toString();
			if (stdout.length > max * 1.5) stdout = stdout.slice(-max);
		});
		child.stderr!.on('data', (d: Buffer) => {
			errFile?.write(d);
			stderr += d.toString();
			if (stderr.length > max * 1.5) stderr = stderr.slice(-max);
		});
		if (opts.input !== undefined) {
			child.stdin!.end(opts.input);
		}
		let timedOut = false;
		const timer = opts.timeoutMs
			? setTimeout(() => {
					timedOut = true;
					try {
						process.kill(-child.pid!, 'SIGTERM');
					} catch {}
					setTimeout(() => {
						try {
							process.kill(-child.pid!, 'SIGKILL');
						} catch {}
					}, 10_000);
				}, opts.timeoutMs)
			: null;
		child.on('close', (code, signal) => {
			if (timer) clearTimeout(timer);
			outFile?.end();
			errFile?.end();
			resolve({
				exitCode: code,
				signal: signal ?? null,
				timedOut,
				durationMs: Date.now() - started,
				stdout: stdout.length > max ? stdout.slice(-max) : stdout,
				stderr: stderr.length > max ? stderr.slice(-max) : stderr,
			});
		});
		child.on('error', (err) => {
			if (timer) clearTimeout(timer);
			resolve({ exitCode: -1, signal: null, timedOut, durationMs: Date.now() - started, stdout, stderr: String(err) });
		});
	});
}

/** Run a shell command line (zsh -lc is avoided on purpose: no user profile). */
export function sh(command: string, opts: ExecOptions): Promise<ExecResult> {
	return exec('/bin/bash', ['-c', command], opts);
}

export function ensureDir(p: string): string {
	if (!existsSync(p)) mkdirSync(p, { recursive: true });
	return p;
}

export function readJson<T>(p: string, fallback?: T): T {
	if (!existsSync(p)) {
		if (fallback !== undefined) return fallback;
		throw new Error(`missing ${p}`);
	}
	return JSON.parse(readFileSync(p, 'utf8')) as T;
}

export function writeJson(p: string, data: unknown): void {
	ensureDir(dirname(p));
	writeFileSync(p, JSON.stringify(data, null, 2) + '\n');
}

export function stripAnsi(s: string): string {
	// eslint-disable-next-line no-control-regex
	return s.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '');
}

export function tail(s: string, lines: number, maxChars: number): string {
	const t = s.split('\n').slice(-lines).join('\n');
	return t.length > maxChars ? t.slice(-maxChars) : t;
}

let logFile: string | null = null;
export function setLogFile(p: string): void {
	ensureDir(dirname(p));
	logFile = p;
}
export function log(msg: string): void {
	const line = `[${new Date().toISOString()}] ${msg}`;
	console.log(line);
	if (logFile) appendFileSync(logFile, line + '\n');
}

export function sleep(ms: number): Promise<void> {
	return new Promise((r) => setTimeout(r, ms));
}

export function shuffle<T>(arr: T[], seed: number): T[] {
	// mulberry32
	let a = seed >>> 0;
	const rand = () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const out = arr.slice();
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(rand() * (i + 1));
		[out[i], out[j]] = [out[j], out[i]];
	}
	return out;
}

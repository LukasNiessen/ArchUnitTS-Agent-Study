/**
 * Harness CLI.
 *   node harness/src/cli.ts plan <name> --stage core --projects a,b --arms A,P,T,PT --models m1,m2 --reps 2 [--seed 42] [--priority 1]
 *   node harness/src/cli.ts run <plan>[,<plan2>] --claude 8 --codex 8 --eval 4 --hours 6
 *   node harness/src/cli.ts eval <runId> <ticketIndex>          (re-evaluate one snapshot on a clone)
 *   node harness/src/cli.ts evalpending <plan>[,<plan2>]        (evaluate all unevaluated snapshots in place; only when nothing runs)
 *   node harness/src/cli.ts prewarm <plan>[,<plan2>] [--concurrency 3]  (create workspaces ahead of the timed run)
 *   node harness/src/cli.ts status <plan>
 */
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_ROOT, MODELS, loadProject, runIdOf, type Arm, type RunSpec } from './config.ts';
import { evaluateChain, loadState, runDir, saveState } from './chain.ts';
import { loadPlan, runSchedule } from './scheduler.ts';
import { log, setLogFile, shuffle, writeJson, readJson } from './util.ts';
import { createWorkspace, releaseWorkspace } from './workspace.ts';

function flag(args: string[], name: string, def?: string): string {
	const i = args.indexOf(`--${name}`);
	if (i >= 0 && args[i + 1] !== undefined) return args[i + 1];
	if (def !== undefined) return def;
	throw new Error(`missing --${name}`);
}

async function main() {
	const [cmd, name, ...rest] = process.argv.slice(2);
	if (cmd === 'plan') {
		const stage = flag(rest, 'stage') as RunSpec['stage'];
		const projects = flag(rest, 'projects').split(',');
		const arms = flag(rest, 'arms').split(',') as Arm[];
		const models = flag(rest, 'models').split(',');
		const reps = Number(flag(rest, 'reps', '1'));
		const seed = Number(flag(rest, 'seed', '20261206'));
		const priority = Number(flag(rest, 'priority', '1'));
		for (const m of models) if (!MODELS[m]) throw new Error(`unknown model ${m}`);
		for (const p of projects) loadProject(p);
		// Blocked randomisation: each (project, model, rep) block holds all arms, in random order, so arms of a block
		// run at about the same time; blocks themselves are shuffled.
		const blocks: RunSpec[][] = [];
		let b = 0;
		for (const project of projects)
			for (const model of models)
				for (let rep = 1; rep <= reps; rep++) {
					const block = shuffle(arms, seed + b++).map((arm) => {
						const s = { stage, project, arm, model, rep };
						return { ...s, runId: runIdOf(s), priority: 0 };
					});
					blocks.push(block);
				}
		// keep rep 1 of every cell ahead of rep 2 (so a deadline cut removes whole reps, not whole cells)
		const ordered = shuffle(blocks, seed).sort((x, y) => x[0].rep - y[0].rep);
		const runs: RunSpec[] = ordered.flat().map((r, i) => ({ ...r, priority: priority * 100_000 + i }));
		const out = join(DATA_ROOT, 'plans', `${name}.json`);
		writeJson(out, { name, createdAt: new Date().toISOString(), seed, stage, projects, arms, models, reps, runs });
		console.log(`wrote ${runs.length} runs to ${out}`);
		return;
	}
	if (cmd === 'run') {
		setLogFile(join(DATA_ROOT, 'logs', `run-${new Date().toISOString().replace(/[:.]/g, '-')}.log`));
		const runs = name.split(',').flatMap((p) => loadPlan(p));
		const hours = Number(flag(rest, 'hours', '6'));
		await runSchedule(runs, {
			slots: { claude: Number(flag(rest, 'claude', '8')), codex: Number(flag(rest, 'codex', '8')) },
			evalSlots: Number(flag(rest, 'eval', '4')),
			softDeadline: Date.now() + hours * 3600_000,
		});
		return;
	}
	if (cmd === 'eval') {
		// Re-evaluate one ticket snapshot in place (the chain must not be running).
		const runId = name;
		const k = Number(rest[0]);
		const plan = readJson<any>(join(runDir(runId), 'state.json'));
		const outDir = join(runDir(runId), `t${k}`, 'eval');
		for (const f of ['eval.json', 'eval-error.json']) if (existsSync(join(outDir, f))) renameSync(join(outDir, f), join(outDir, `${f}.prev-${Date.now()}`));
		await evaluateChain(plan.spec);
		const r = readJson<any>(join(outDir, 'eval.json'));
		console.log(JSON.stringify({ hidden: r.hidden?.perTicket, arch: r.arch?.archunit?.violations?.length }, null, 2));
		return;
	}
	if (cmd === 'evalpending') {
		// Evaluate every finished chain snapshot that has no eval.json yet: `--concurrency N` chains at a time,
		// optionally only `--projects a,b`. Used for deferred evaluation after the agent runs (quiet machine).
		const only = flag(rest, 'projects', '');
		const runs = name
			.split(',')
			.flatMap((p) => loadPlan(p))
			.filter((r) => !only || only.split(',').includes(r.project))
			.filter((r) => {
				const s = loadState(r);
				return s.workspace && s.tickets.some((t) => t.status === 'done' && !existsSync(join(runDir(r.runId), `t${t.index}`, 'eval', 'eval.json')));
			});
		const conc = Number(flag(rest, 'concurrency', '1'));
		setLogFile(join(DATA_ROOT, 'logs', `evalpending-${new Date().toISOString().replace(/[:.]/g, '-')}.log`));
		log(`evalpending: ${runs.length} chains, concurrency ${conc}`);
		let next = 0;
		await Promise.all(
			Array.from({ length: conc }, async () => {
				while (next < runs.length) {
					const r = runs[next++]!;
					try {
						await evaluateChain(r);
					} catch (e) {
						log(`evalpending ERROR ${r.runId}: ${String((e as Error)?.message ?? e).slice(0, 300)}`);
					}
				}
			}),
		);
		log('evalpending: done');
		return;
	}
	if (cmd === 'prewarm') {
		const runs = name.split(',').flatMap((p) => loadPlan(p));
		const todo = runs.filter((r) => {
			const s = loadState(r);
			return s.status === 'pending' && !(s.workspace?.image && existsSync(s.workspace.image));
		});
		const conc = Number(flag(rest, 'concurrency', '3'));
		let next = 0;
		let done = 0;
		const t0 = Date.now();
		await Promise.all(
			Array.from({ length: conc }, async () => {
				while (next < todo.length) {
					const r = todo[next++]!;
					const s = loadState(r);
					s.workspace = await createWorkspace(loadProject(r.project), r.arm);
					saveState(s);
					writeJson(join(runDir(r.runId), 'workspace.json'), s.workspace);
					// keep the number of attached images small; runChain re-attaches in ~1 s
					await releaseWorkspace(s.workspace);
					done++;
					log(`prewarm ${done}/${todo.length} ${r.runId} (${((Date.now() - t0) / 60000).toFixed(1)} min)`);
				}
			}),
		);
		return;
	}
	if (cmd === 'cicheck') {
		// Gate: on the untouched base, simulated CI (exactly as the harness runs it) and the functional test command
		// (exactly as evaluation runs it) must be green, for the no-tests variant (arm P) and the tests variant (arm PT).
		const { runCi, ciEnv } = await import('./ci.ts');
		const { sh } = await import('./util.ts');
		const outDir = join(DATA_ROOT, 'cicheck');
		mkdirSync(outDir, { recursive: true });
		let ok = true;
		for (const pid of name.split(',')) {
			const project = loadProject(pid);
			for (const arm of ['P', 'PT'] as Arm[]) {
				const ws = await createWorkspace(project, arm);
				const ci = await runCi(ws.dir, project.commands.ci, join(outDir, `${pid}-${arm}-ci.log`));
				const ft = await sh(project.commands.test, { cwd: ws.dir, env: ciEnv(), timeoutMs: 1_200_000 });
				writeFileSync(join(outDir, `${pid}-${arm}-test.log`), ft.stdout + ft.stderr);
				// the functional suite must also be green in the agents' own tool environment (Codex CLI exports these)
				const agentEnv = { ...ciEnv(), NO_COLOR: '1', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', LC_CTYPE: 'C.UTF-8', CODEX_CI: '1', PAGER: 'cat' };
				const fa = await sh(project.commands.test, { cwd: ws.dir, env: agentEnv, timeoutMs: 1_200_000 });
				writeFileSync(join(outDir, `${pid}-${arm}-test-agentenv.log`), fa.stdout + fa.stderr);
				const st = await sh('git status --porcelain', { cwd: ws.dir, timeoutMs: 60_000 });
				const clean = st.stdout.trim() === '';
				log(`cicheck ${pid} ${arm}: ci=${ci.passed ? 'green' : 'RED'} (${(ci.durationMs / 1000).toFixed(1)} s), test=${ft.exitCode === 0 ? 'green' : 'RED'}, test(agent env)=${fa.exitCode === 0 ? 'green' : 'RED'}, worktree=${clean ? 'clean' : 'DIRTY: ' + st.stdout.trim().split('\n').slice(0, 5).join(' ')}`);
				ok &&= ci.passed && ft.exitCode === 0 && fa.exitCode === 0 && clean;
				await releaseWorkspace(ws);
				if (ws.image) rmSync(ws.image, { force: true });
			}
		}
		console.log(ok ? 'CICHECK PASSED' : 'CICHECK FAILED');
		process.exitCode = ok ? 0 : 1;
		return;
	}
	if (cmd === 'status') {
		const runs = name.split(',').flatMap((p) => loadPlan(p));
		const counts: Record<string, number> = {};
		let ticketsDone = 0;
		for (const r of runs) {
			const s = loadState(r);
			counts[s.status] = (counts[s.status] ?? 0) + 1;
			ticketsDone += s.tickets.filter((t) => t.status === 'done').length;
		}
		console.log(JSON.stringify({ runs: runs.length, counts, ticketsDone }, null, 2));
		if (existsSync(join(DATA_ROOT, 'scheduler-status.json'))) console.log(JSON.stringify(readJson(join(DATA_ROOT, 'scheduler-status.json')), null, 2));
		return;
	}
	console.error('unknown command');
	process.exit(2);
}

main().catch((e) => {
	log(`FATAL ${String(e?.stack ?? e)}`);
	process.exit(1);
});

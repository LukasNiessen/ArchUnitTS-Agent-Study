import { join } from 'node:path';
import { DATA_ROOT, MODELS, type Harness, type RunSpec } from './config.ts';
import { RateLimitError, loadState, runChain, type EvalJob } from './chain.ts';
import { log, readJson, sleep, writeJson } from './util.ts';

export interface SchedulerOptions {
	slots: Record<Harness, number>;
	evalSlots: number;
	/** No new chains start after this time (ms epoch). */
	softDeadline: number;
	/** Polling interval. */
	tickMs?: number;
}

class EvalQueue {
	private q: EvalJob[] = [];
	private active = 0;
	private slots: number;
	constructor(slots: number) {
		this.slots = slots;
	}
	push(job: EvalJob) {
		this.q.push(job);
		this.pump();
	}
	private pump() {
		while (this.active < this.slots && this.q.length) {
			const job = this.q.shift()!;
			this.active++;
			job().finally(() => {
				this.active--;
				this.pump();
			});
		}
	}
	get size() {
		return this.q.length + this.active;
	}
	async drain() {
		while (this.size > 0) await sleep(2000);
	}
}

export async function runSchedule(runs: RunSpec[], opts: SchedulerOptions): Promise<void> {
	const evalQ = new EvalQueue(opts.evalSlots);
	const pending = runs.filter((r) => loadState(r).status !== 'done').sort((a, b) => a.priority - b.priority);
	const active: Record<Harness, number> = { claude: 0, codex: 0 };
	const pausedUntil: Record<Harness, number> = { claude: 0, codex: 0 };
	const backoff: Record<Harness, number> = { claude: 5 * 60_000, codex: 5 * 60_000 };
	const failures: Record<string, number> = {};
	const statusFile = join(DATA_ROOT, 'scheduler-status.json');
	log(`scheduler: ${pending.length} runs pending; slots ${JSON.stringify(opts.slots)}; soft deadline ${new Date(opts.softDeadline).toISOString()}`);

	const writeStatus = () =>
		writeJson(statusFile, {
			at: new Date().toISOString(),
			pending: pending.length,
			active,
			pausedUntil: { claude: new Date(pausedUntil.claude).toISOString(), codex: new Date(pausedUntil.codex).toISOString() },
			evalQueue: evalQ.size,
			failures,
		});

	while (true) {
		const now = Date.now();
		for (const h of ['claude', 'codex'] as Harness[]) {
			while (active[h] < opts.slots[h] && now >= pausedUntil[h] && now < opts.softDeadline) {
				const idx = pending.findIndex((r) => MODELS[r.model].harness === h);
				if (idx < 0) break;
				const spec = pending.splice(idx, 1)[0];
				active[h]++;
				log(`start ${spec.runId} (${h} active=${active[h]})`);
				// evalSlots = 0: evaluation is deferred to `cli evalpending` (run after all agent work, on a quiet machine)
				runChain(spec, opts.evalSlots > 0 ? (job) => evalQ.push(job) : () => {})
					.then(() => {
						log(`finished ${spec.runId}`);
						backoff[h] = 5 * 60_000;
					})
					.catch((err) => {
						if (err instanceof RateLimitError) {
							pausedUntil[h] = Date.now() + backoff[h];
							log(`RATE LIMIT on ${h}: pausing ${backoff[h] / 60000} min (${err.message.slice(0, 200)})`);
							backoff[h] = Math.min(backoff[h] * 2, 60 * 60_000);
							pending.unshift(spec);
						} else {
							failures[spec.runId] = (failures[spec.runId] ?? 0) + 1;
							log(`ERROR in ${spec.runId} (#${failures[spec.runId]}): ${String(err?.message ?? err).slice(0, 300)}`);
							if (failures[spec.runId] < 4) pending.push(spec);
						}
					})
					.finally(() => {
						active[h]--;
					});
			}
		}
		writeStatus();
		const anyActive = active.claude + active.codex > 0;
		const canStartMore = pending.length > 0 && Date.now() < opts.softDeadline;
		if (!anyActive && !canStartMore) break;
		await sleep(opts.tickMs ?? 5000);
	}
	log(`scheduler: chains finished; waiting for ${evalQ.size} evaluations`);
	await evalQ.drain();
	writeStatus();
	log('scheduler: all done');
}

export function loadPlan(name: string): RunSpec[] {
	return readJson<{ runs: RunSpec[] }>(join(DATA_ROOT, 'plans', `${name}.json`)).runs;
}

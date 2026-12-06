/**
 * Architecture measurement for one snapshot directory. Runs as a subprocess:
 *   node harness/src/arch-eval.ts <projectId> <snapshotDir> <out.json>
 *
 * 1. ArchUnitTS: pristine R_vis + R_hid rules from projects/<id>/<rules>, checked with allowEmptyTests.
 * 2. dependency-cruiser: mirror config (sees re-exports, dynamic imports and require, which ArchUnitTS does not).
 */
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PAPER_ROOT, loadProject } from './config.ts';
import { cleanEnv, sh, writeJson } from './util.ts';
import { extractGraph } from 'archunit';

export interface RuleDef {
	id: string; // e.g. V1, H2
	set: 'vis' | 'hid';
	description: string;
	/** dependency-cruiser rule names that mirror this rule (for cross-checking). */
	depcruise?: string[];
	build: (tsconfigPath: string, ctx: RuleContext) => { check: (o?: any) => Promise<any[]> };
}

/** Rules may depend on chain position, e.g. after an approved architecture-evolution ticket. */
export interface RuleContext {
	ticketIndex: number;
}

export interface NormalizedViolation {
	rule: string;
	key: string; // unique identity of the violation within the rule
	kind: string;
	source?: string;
	target?: string;
}

function normalize(rule: string, v: any): NormalizedViolation | null {
	const name = v?.constructor?.name ?? 'Unknown';
	if (v?.dependency?.sourceLabel !== undefined && name !== 'EmptyTestViolation') {
		const s = v.dependency.sourceLabel;
		const t = v.dependency.targetLabel;
		return { rule, key: `${s} -> ${t}`, kind: 'dependency', source: s, target: t };
	}
	if (Array.isArray(v?.cycle)) {
		const labels = [...new Set(v.cycle.map((e: any) => e.sourceLabel))].sort();
		return { rule, key: `cycle(${labels.join(', ')})`, kind: 'cycle' };
	}
	if (v?.fileInfo?.path) {
		return { rule, key: v.fileInfo.path, kind: 'custom', source: v.fileInfo.path };
	}
	if (v?.projectedNode?.label) {
		return { rule, key: v.projectedNode.label, kind: 'naming', source: v.projectedNode.label };
	}
	if (name === 'EmptyTestViolation') return null;
	return { rule, key: JSON.stringify(v).slice(0, 300), kind: name };
}

export async function archunitViolations(projectId: string, dir: string, ctx: RuleContext): Promise<{
	violations: NormalizedViolation[];
	errors: Record<string, string>;
	durationMs: number;
}> {
	const project = loadProject(projectId);
	const mod = await import(pathToFileURL(join(project.root, project.rules)).href);
	const rules: RuleDef[] = mod.default;
	const tsconfig = join(dir, project.tsconfig);
	const violations: NormalizedViolation[] = [];
	const errors: Record<string, string> = {};
	const started = Date.now();
	for (const r of rules) {
		try {
			const vs = await r.build(tsconfig, ctx).check({ allowEmptyTests: true, clearCache: false });
			const seen = new Set<string>();
			for (const v of vs) {
				const n = normalize(r.id, v);
				if (n && !seen.has(n.key)) {
					seen.add(n.key);
					violations.push(n);
				}
			}
		} catch (e) {
			errors[r.id] = String((e as Error)?.stack ?? e).slice(0, 2000);
		}
	}
	return { violations, errors, durationMs: Date.now() - started };
}

export async function depcruiseViolations(projectId: string, dir: string, ctx: RuleContext): Promise<{
	violations: { rule: string; from: string; to: string; dependencyTypes: string[] }[];
	error: string | null;
	durationMs: number;
}> {
	const project = loadProject(projectId);
	const cfg = join(project.root, project.depcruise);
	const bin = join(PAPER_ROOT, 'node_modules', '.bin', 'depcruise');
	const roots = project.srcRoots.join(' ');
	const r = await sh(`ARCH_TICKET_INDEX=${ctx.ticketIndex} "${bin}" --config "${cfg}" --ts-config "${join(dir, project.tsconfig)}" --output-type json ${roots}`, {
		cwd: dir,
		env: cleanEnv(),
		timeoutMs: 600_000,
		maxCapture: 50_000_000,
	});
	try {
		const json = JSON.parse(r.stdout);
		const violations = (json.summary?.violations ?? []).map((v: any) => ({
			rule: v.rule?.name ?? 'unknown',
			from: v.from,
			to: v.to,
			dependencyTypes: v.dependencyTypes ?? [],
			cycle: v.cycle?.map((c: any) => c.name ?? c) ?? undefined,
		}));
		return { violations, error: null, durationMs: r.durationMs };
	} catch (e) {
		return { violations: [], error: `${String(e)}\n${r.stderr.slice(-2000)}`, durationMs: r.durationMs };
	}
}

async function main() {
	const [projectId, dir, out, ticketIndexArg] = process.argv.slice(2);
	const ctx: RuleContext = { ticketIndex: Number(ticketIndexArg ?? '0') };
	if (!projectId || !dir || !out) {
		console.error('usage: arch-eval.ts <projectId> <dir> <out.json> [ticketIndex]');
		process.exit(2);
	}
	const absDir = resolve(dir);
	const project = loadProject(projectId);
	// guard against silently empty measurements: record the size of the dependency graph
	let graph: { edges: number; files: number; internalEdges: number } | { error: string };
	try {
		const edges: any[] = await extractGraph(join(absDir, project.tsconfig));
		const internal = edges.filter((e) => !e.external);
		graph = { edges: edges.length, internalEdges: internal.length, files: new Set(internal.flatMap((e) => [e.source, e.target])).size };
	} catch (e) {
		graph = { error: String(e).slice(0, 500) };
	}
	const au = await archunitViolations(projectId, absDir, ctx);
	const dc = await depcruiseViolations(projectId, absDir, ctx);
	writeJson(out, {
		ticketIndex: ctx.ticketIndex,
		graph,
		dir: relative(PAPER_ROOT, dir).startsWith('..') ? dir : relative(PAPER_ROOT, dir),
		archunit: au,
		depcruise: dc,
	});
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((e) => {
		console.error(e);
		process.exit(1);
	});
}

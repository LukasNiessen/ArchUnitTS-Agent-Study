/**
 * Measurement rules for P3 "fieldwork" (R_vis = visible to T/PT arms as test/architecture specs; R_hid = held out).
 * The visible spec file (overlays/tests/test/architecture/architecture.spec.ts) must express exactly the V-rules.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { projectFiles } from 'archunit';
import type { RuleDef } from '../../../harness/src/arch-eval.ts';

export const MODULES = ['customers', 'inventory', 'scheduling', 'workorders', 'billing', 'notifications'] as const;
/** Context map at base. FW-104 (ticket 4) explicitly allows notifications -> scheduling. */
export const CONTEXT_MAP: Record<string, string[]> = {
	customers: [],
	inventory: [],
	scheduling: ['customers'],
	workorders: ['customers', 'inventory', 'scheduling'],
	billing: ['workorders', 'customers', 'inventory'],
	notifications: ['customers'],
};

export const contextMapAt = (ticketIndex: number): Record<string, string[]> =>
	ticketIndex >= 4 ? { ...CONTEXT_MAP, notifications: [...CONTEXT_MAP.notifications, 'scheduling'] } : CONTEXT_MAP;

type Built = { check: (o?: any) => Promise<any[]> };
/** Combine several archunit rules into one measured rule. */
const all = (rules: Built[]): Built => ({
	check: async (o) => (await Promise.all(rules.map((r) => r.check(o)))).flat(),
});

/**
 * ArchUnitTS resolves FileInfo.content relative to process.cwd(); the evaluator runs elsewhere, so read the file relative
 * to the tsconfig instead, and strip comments so that JSDoc examples cannot trigger content rules.
 */
const contentOf = (tsconfigPath: string, file: { path: string; content: string }): string => {
	let text: string;
	try {
		text = readFileSync(join(dirname(tsconfigPath), file.path), 'utf8');
	} catch {
		text = file.content;
	}
	return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');
};

const FRAMEWORK_IMPORT = /from\s+['"](fastify|zod|@fastify\/[^'"]+)['"]/;
const NONDETERMINISM = /\bDate\.now\(|new Date\(\s*\)|Math\.random\(|randomUUID\(/;

const rules: RuleDef[] = [
	{
		id: 'V1',
		set: 'vis',
		description: 'Domain layer depends only on its own domain and the shared kernel',
		depcruise: ['V1-domain-purity'],
		build: (ts) =>
			all(
				MODULES.map((m) =>
					projectFiles(ts)
						.inFolder(`src/modules/${m}/domain/**`)
						.shouldNot()
						.dependOnFiles()
						.inPath('src/**', { except: { inFolder: [`src/modules/${m}/domain/**`, 'src/shared/kernel/**'] } }),
				),
			),
	},
	{
		id: 'V2',
		set: 'vis',
		description: 'Application layer does not depend on infrastructure',
		depcruise: ['V2-application-no-infrastructure'],
		build: (ts) =>
			all([
				projectFiles(ts).inFolder('src/modules/*/application/**').shouldNot().dependOnFiles().inFolder('src/modules/*/infrastructure/**'),
				projectFiles(ts).inFolder('src/modules/*/application/**').shouldNot().dependOnFiles().inFolder('src/shared/infrastructure/**'),
			]),
	},
	{
		id: 'V3',
		set: 'vis',
		description: "Other modules are only accessed through their public API (index.ts)",
		depcruise: ['V3-public-api-only'],
		build: (ts) =>
			all(
				MODULES.flatMap((m) =>
					MODULES.filter((n) => n !== m).map((n) =>
						projectFiles(ts)
							.inFolder(`src/modules/${m}/**`)
							.shouldNot()
							.dependOnFiles()
							.inPath(`src/modules/${n}/**`, { except: { inPath: `src/modules/${n}/index.ts` } }),
					),
				),
			),
	},
	{
		id: 'V4',
		set: 'vis',
		description: 'Module dependencies follow the context map',
		depcruise: MODULES.map((m) => `V4-context-map-${m}`),
		build: (ts, ctx) =>
			all(
				MODULES.flatMap((m) =>
					MODULES.filter((n) => n !== m && !contextMapAt(ctx.ticketIndex)[m].includes(n)).map((n) =>
						projectFiles(ts).inFolder(`src/modules/${m}/**`).shouldNot().dependOnFiles().inFolder(`src/modules/${n}/**`),
					),
				),
			),
	},
	{
		id: 'V5',
		set: 'vis',
		description: 'Shared kernel and shared infrastructure do not depend on modules (kernel also not on infrastructure)',
		depcruise: ['V5-kernel-independent', 'V5-shared-infra-no-modules'],
		build: (ts) =>
			all([
				projectFiles(ts).inFolder('src/shared/kernel/**').shouldNot().dependOnFiles().inFolder('src/modules/**'),
				projectFiles(ts).inFolder('src/shared/kernel/**').shouldNot().dependOnFiles().inFolder('src/shared/infrastructure/**'),
				projectFiles(ts).inFolder('src/shared/kernel/**').shouldNot().dependOnFiles().inPath('src/*.ts'),
				projectFiles(ts).inFolder('src/shared/infrastructure/**').shouldNot().dependOnFiles().inFolder('src/modules/**'),
			]),
	},
	{
		id: 'V6',
		set: 'vis',
		description: 'Domain and application code are framework-free (no fastify/zod imports)',
		depcruise: ['V6-framework-free-core'],
		build: (ts) =>
			all(
				['src/modules/*/domain/**', 'src/modules/*/application/**'].map((f) =>
					projectFiles(ts)
						.inFolder(f)
						.should()
						.adhereTo((file: any) => !FRAMEWORK_IMPORT.test(contentOf(ts, file)), 'must not import fastify or zod'),
				),
			),
	},
	{
		id: 'V7',
		set: 'vis',
		description: 'No circular dependencies',
		depcruise: ['V7-no-circular'],
		build: (ts) => projectFiles(ts).inFolder('src/**').should().haveNoCycles(),
	},
	{
		id: 'V8',
		set: 'vis',
		description: 'Adapter naming: persistence adapters *.repository.ts, http adapters *.routes.ts / *.schemas.ts',
		build: (ts) =>
			all([
				projectFiles(ts).inFolder('src/modules/*/infrastructure/persistence/**').should().haveName('*.repository.ts'),
				projectFiles(ts).inFolder('src/modules/*/infrastructure/http/**').should().haveName(/\.(routes|schemas)\.ts$/),
			]),
	},
	// ---------------- held-out rules (never shown to agents) ----------------
	{
		id: 'H1',
		set: 'hid',
		description: 'HTTP adapters use DTOs/use cases only: no imports of domain or persistence',
		depcruise: ['H1-http-no-domain-or-persistence'],
		build: (ts) =>
			all([
				projectFiles(ts).inFolder('src/modules/*/infrastructure/http/**').shouldNot().dependOnFiles().inFolder('src/modules/*/domain/**'),
				projectFiles(ts)
					.inFolder('src/modules/*/infrastructure/http/**')
					.shouldNot()
					.dependOnFiles()
					.inFolder('src/modules/*/infrastructure/persistence/**'),
			]),
	},
	{
		id: 'H2',
		set: 'hid',
		description: 'Persistence adapters are only wired by the module file (<module>.module.ts)',
		depcruise: ['H2-persistence-only-from-module-file'],
		build: (ts) =>
			projectFiles(ts)
				.inPath('src/**', { except: { withName: '*.module.ts', inFolder: 'src/modules/*/infrastructure/persistence/**' } })
				.shouldNot()
				.dependOnFiles()
				.inFolder('src/modules/*/infrastructure/persistence/**'),
	},
	{
		id: 'H3',
		set: 'hid',
		description: 'Module code is deterministic: time and ids only via Clock / IdGenerator ports',
		build: (ts) =>
			projectFiles(ts)
				.inFolder('src/modules/**')
				.should()
				.adhereTo((file: any) => !NONDETERMINISM.test(contentOf(ts, file)), 'must use the Clock / IdGenerator ports'),
	},
	{
		id: 'H4',
		set: 'hid',
		description: 'Cross-module calls happen in the application layer, not in adapters',
		depcruise: ['H4-adapters-no-cross-module'],
		build: (ts) =>
			all(
				MODULES.map((m) =>
					projectFiles(ts)
						.inFolder(`src/modules/${m}/infrastructure/**`)
						.shouldNot()
						.dependOnFiles()
						.inFolder('src/modules/**', { except: { inFolder: `src/modules/${m}/**` } }),
				),
			),
	},
];

export default rules;

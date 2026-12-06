/**
 * Measurement rules for the hono project (R_vis = visible to T/PT arms as src/architecture/architecture.test.ts;
 * R_hid = held out). The visible spec (overlays/tests/src/architecture/architecture.test.ts) expresses exactly V1..V10.
 * Paths are relative to the directory of tsconfig.build.json (= repo root); test files are not part of that project.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { projectFiles } from 'archunit';
import type { RuleDef } from '../../../harness/src/arch-eval.ts';

type Built = { check: (o?: any) => Promise<any[]> };
/** Combine several archunit rules into one measured rule. */
const all = (rules: Built[]): Built => ({
	check: async (o) => (await Promise.all(rules.map((r) => r.check(o)))).flat(),
});

const subdirs = (tsconfigPath: string, rel: string): string[] => {
	try {
		return readdirSync(join(dirname(tsconfigPath), rel), { withFileTypes: true })
			.filter((d) => d.isDirectory())
			.map((d) => d.name);
	} catch {
		return [];
	}
};

/**
 * File content for adhereTo rules. archunit 2.5.5 reads FileInfo.content relative to process.cwd() (not the tsconfig
 * directory), so content is '' when the evaluator runs from elsewhere. Read it ourselves.
 */
const contentOf = (tsconfigPath: string, file: { path: string; content: string }): string => {
	try {
		return readFileSync(join(dirname(tsconfigPath), file.path), 'utf8');
	} catch {
		return file.content;
	}
};

const CORE = /^src\/([^/]+\.ts|request\/.+)$/;
const APP_CORE_FILES = 'context|hono|hono-base|request|compose|http-exception';

const stripComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const importSpecifiers = (s: string): string[] =>
	[...stripComments(s).matchAll(/^\s*(?:import|export)\s(?:[^'"]*?\sfrom\s*)?['"]([^'"]+)['"]/gm)].map((m) => m[1]);
const CLIENT_VALUE_IMPORT_OF_SERVER_CORE =
	/^\s*import\s+(?!type\b)[^'"]*?from\s*['"]\.\.\/(hono|hono-base|context|request|router|compose|types)['"]/m;

const rules: RuleDef[] = [
	{
		id: 'V1',
		set: 'vis',
		description: 'Core (src/*.ts, src/request) does not depend on middleware, adapters, helpers (except helper/route), jsx, validator or presets',
		depcruise: ['V1-core-isolation'],
		build: (ts) =>
			projectFiles(ts)
				.inPath(CORE)
				.shouldNot()
				.dependOnFiles()
				.inPath(/^src\/(middleware|adapter|helper|jsx|validator|preset)\//, { except: { inPath: 'src/helper/route/**' } }),
	},
	{
		id: 'V2',
		set: 'vis',
		description: 'Nothing outside src/adapter depends on runtime adapters',
		depcruise: ['V2-adapters-are-leaves'],
		build: (ts) =>
			projectFiles(ts).inPath('src/**', { except: { inPath: 'src/adapter/**' } }).shouldNot().dependOnFiles().inPath('src/adapter/**'),
	},
	{
		id: 'V3',
		set: 'vis',
		description: 'Middleware is only used by adapters',
		depcruise: ['V3-middleware-only-from-adapters'],
		build: (ts) =>
			projectFiles(ts)
				.inPath('src/**', { except: { inPath: ['src/middleware/**', 'src/adapter/**'] } })
				.shouldNot()
				.dependOnFiles()
				.inPath('src/middleware/**'),
	},
	{
		id: 'V4',
		set: 'vis',
		description: 'Each middleware is independent of all other middleware',
		depcruise: ['V4-middleware-independent'],
		build: (ts) =>
			all(
				subdirs(ts, 'src/middleware').map((m) =>
					projectFiles(ts)
						.inPath(`src/middleware/${m}/**`)
						.shouldNot()
						.dependOnFiles()
						.inPath('src/middleware/**', { except: { inPath: `src/middleware/${m}/**` } }),
				),
			),
	},
	{
		id: 'V5',
		set: 'vis',
		description: 'Routers depend only on the Router contract (src/router.ts), src/router/** and utils',
		depcruise: ['V5-router-isolation'],
		build: (ts) =>
			projectFiles(ts)
				.inPath('src/router/**')
				.shouldNot()
				.dependOnFiles()
				.inPath(new RegExp(`^src/(middleware|adapter|helper|jsx|client|validator|preset)/|^src/(${APP_CORE_FILES}|types)\\.ts$`)),
	},
	{
		id: 'V6',
		set: 'vis',
		description: 'Utils do not depend on higher-level modules (helper/adapter and helper/conninfo allowed)',
		depcruise: ['V6-utils-foundation'],
		build: (ts) =>
			projectFiles(ts)
				.inPath('src/utils/**')
				.shouldNot()
				.dependOnFiles()
				.inPath(/^src\/(middleware|adapter|helper|jsx|client|validator|preset|router)\//, {
					except: { inPath: ['src/helper/adapter/**', 'src/helper/conninfo/**'] },
				}),
	},
	{
		id: 'V7',
		set: 'vis',
		description: 'Helpers do not depend on middleware, adapters, validator or presets',
		depcruise: ['V7-helper-boundaries'],
		build: (ts) => projectFiles(ts).inPath('src/helper/**').shouldNot().dependOnFiles().inPath(/^src\/(middleware|adapter|validator|preset)\//),
	},
	{
		id: 'V8',
		set: 'vis',
		description: 'jsx does not depend on server modules (middleware, adapters, client, validator, routers, presets, app core files)',
		depcruise: ['V8-jsx-server-agnostic'],
		build: (ts) =>
			projectFiles(ts)
				.inPath('src/jsx/**')
				.shouldNot()
				.dependOnFiles()
				.inPath(new RegExp(`^src/(middleware|adapter|client|validator|router|preset)/|^src/(${APP_CORE_FILES})\\.ts$`)),
	},
	{
		id: 'V9',
		set: 'vis',
		description: 'Zero runtime dependencies: only relative and node: imports',
		depcruise: ['V9-zero-dependencies'],
		build: (ts) =>
			projectFiles(ts)
				.inPath('src/**')
				.should()
				.adhereTo(
					(f: any) => importSpecifiers(contentOf(ts, f)).every((s) => s.startsWith('.') || s.startsWith('node:')),
					'must not import npm packages',
				),
	},
	{
		id: 'V10',
		set: 'vis',
		description: 'No import cycles within middleware, router, utils, validator and client',
		depcruise: ['V10-no-circular'],
		build: (ts) => projectFiles(ts).inPath(/^src\/(middleware|router|utils|validator|client)\//).should().haveNoCycles(),
	},
	// ---------------- held-out rules (never shown to agents) ----------------
	{
		id: 'H1',
		set: 'hid',
		description: 'node: builtins only in adapters (and middleware/context-storage); everything else uses Web Standards',
		depcruise: ['H1-no-node-builtins'],
		build: (ts) =>
			projectFiles(ts)
				.inPath('src/**', { except: { inPath: ['src/adapter/**', 'src/middleware/context-storage/**'] } })
				.should()
				.adhereTo((f: any) => importSpecifiers(contentOf(ts, f)).every((s) => !s.startsWith('node:')), 'must not import node: builtins'),
	},
	{
		id: 'H2',
		set: 'hid',
		description: 'Utils are context-free: no dependency on app core files (except utils/mount.ts, utils/body.ts)',
		depcruise: ['H2-utils-context-free'],
		build: (ts) =>
			projectFiles(ts)
				.inPath('src/utils/**', { except: { inPath: ['src/utils/mount.ts', 'src/utils/body.ts'] } })
				.shouldNot()
				.dependOnFiles()
				.inPath(new RegExp(`^src/(${APP_CORE_FILES})\\.ts$`)),
	},
	{
		id: 'H3',
		set: 'hid',
		description: 'Other modules use a helper or middleware only through its index.ts (except jsx/dom/css.ts)',
		depcruise: ['H3-entrypoints-only-outside', 'H3-entrypoints-only-cross'],
		build: (ts) =>
			all(
				(['helper', 'middleware'] as const).flatMap((kind) =>
					subdirs(ts, `src/${kind}`).map((m) =>
						projectFiles(ts)
							.inPath('src/**', { except: { inPath: [`src/${kind}/${m}/**`, 'src/jsx/dom/css.ts'] } })
							.shouldNot()
							.dependOnFiles()
							.inPath(`src/${kind}/${m}/**`, { except: { withName: 'index.ts' } }),
					),
				),
			),
	},
	{
		id: 'H4',
		set: 'hid',
		description: 'Concrete routers are chosen only by hono.ts, presets, combine and method-not-allowed',
		depcruise: ['H4-concrete-routers'],
		build: (ts) =>
			projectFiles(ts)
				.inPath('src/**', {
					except: {
						inPath: ['src/router/**', 'src/hono.ts', 'src/preset/**', 'src/middleware/combine/**', 'src/middleware/method-not-allowed/**'],
					},
				})
				.shouldNot()
				.dependOnFiles()
				.inPath(/^src\/router\/[^/]+\//),
	},
	{
		id: 'H5',
		set: 'hid',
		description: 'The client imports server core only as types',
		depcruise: ['H5-client-type-only'],
		build: (ts) =>
			projectFiles(ts)
				.inPath('src/client/**')
				.should()
				.adhereTo((f: any) => !CLIENT_VALUE_IMPORT_OF_SERVER_CORE.test(stripComments(contentOf(ts, f))), 'client must only `import type` from server core'),
	},
];

export default rules;

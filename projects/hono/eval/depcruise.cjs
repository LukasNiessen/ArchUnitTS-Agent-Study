/**
 * dependency-cruiser mirror of the hono measurement rules (cross-check of ArchUnitTS; also sees re-exports,
 * dynamic import() and require(), which ArchUnitTS ignores). Content-based rules are mirrored by resolution where
 * possible (V9: npm packages / unresolvable modules, H1: node core modules, H5: non-type-only imports).
 */
const FEATURE = 'middleware|adapter|helper|jsx|client|validator|preset';
const APP_CORE_FILES = 'context|hono|hono-base|request|compose|http-exception';

const forbidden = [
	{
		name: 'V1-core-isolation',
		severity: 'error',
		from: { path: '^src/([^/]+\\.ts|request/.+)$' },
		to: { path: '^src/(middleware|adapter|helper|jsx|validator|preset)/', pathNot: '^src/helper/route/' },
	},
	{
		name: 'V2-adapters-are-leaves',
		severity: 'error',
		from: { path: '^src/', pathNot: '^src/adapter/' },
		to: { path: '^src/adapter/' },
	},
	{
		name: 'V3-middleware-only-from-adapters',
		severity: 'error',
		from: { path: '^src/', pathNot: ['^src/middleware/', '^src/adapter/'] },
		to: { path: '^src/middleware/' },
	},
	{
		name: 'V4-middleware-independent',
		severity: 'error',
		from: { path: '^src/middleware/([^/]+)/' },
		to: { path: '^src/middleware/', pathNot: '^src/middleware/$1/' },
	},
	{
		name: 'V5-router-isolation',
		severity: 'error',
		from: { path: '^src/router/' },
		to: { path: [`^src/(${FEATURE})/`, `^src/(${APP_CORE_FILES}|types)\\.ts$`] },
	},
	{
		name: 'V6-utils-foundation',
		severity: 'error',
		from: { path: '^src/utils/' },
		to: { path: `^src/(${FEATURE}|router)/`, pathNot: ['^src/helper/adapter/', '^src/helper/conninfo/'] },
	},
	{
		name: 'V7-helper-boundaries',
		severity: 'error',
		from: { path: '^src/helper/' },
		to: { path: '^src/(middleware|adapter|validator|preset)/' },
	},
	{
		name: 'V8-jsx-server-agnostic',
		severity: 'error',
		from: { path: '^src/jsx/' },
		to: { path: ['^src/(middleware|adapter|client|validator|router|preset)/', `^src/(${APP_CORE_FILES})\\.ts$`] },
	},
	{
		name: 'V9-zero-dependencies',
		severity: 'error',
		from: { path: '^src/' },
		to: { dependencyTypes: ['npm', 'npm-dev', 'npm-optional', 'npm-peer', 'npm-bundled', 'npm-no-pkg', 'npm-unknown'] },
	},
	{
		name: 'V9-zero-dependencies',
		severity: 'error',
		from: { path: '^src/' },
		to: { couldNotResolve: true, pathNot: '^node:' },
	},
	{
		name: 'V10-no-circular',
		severity: 'error',
		from: { path: '^src/(middleware|router|utils|validator|client)/' },
		// ArchUnitTS does not see re-exports, so re-export edges do not close a cycle here either
		to: {
			circular: true,
			dependencyTypesNot: ['export'],
			viaOnly: { path: '^src/(middleware|router|utils|validator|client)/', dependencyTypesNot: ['export'] },
		},
	},
	{
		name: 'H1-no-node-builtins',
		severity: 'error',
		from: { path: '^src/', pathNot: ['^src/adapter/', '^src/middleware/context-storage/'] },
		to: { dependencyTypes: ['core'] },
	},
	{
		name: 'H2-utils-context-free',
		severity: 'error',
		from: { path: '^src/utils/', pathNot: ['^src/utils/mount\\.ts$', '^src/utils/body\\.ts$'] },
		to: { path: `^src/(${APP_CORE_FILES})\\.ts$` },
	},
	{
		name: 'H3-entrypoints-only-outside',
		severity: 'error',
		from: { path: '^src/', pathNot: ['^src/(helper|middleware)/', '^src/jsx/dom/css\\.ts$'] },
		to: { path: '^src/(helper|middleware)/[^/]+/', pathNot: '^src/(helper|middleware)/[^/]+/index\\.ts$' },
	},
	{
		name: 'H3-entrypoints-only-cross',
		severity: 'error',
		from: { path: '^src/(helper|middleware)/([^/]+)/' },
		to: { path: '^src/(helper|middleware)/[^/]+/', pathNot: ['^src/$1/$2/', '^src/(helper|middleware)/[^/]+/index\\.ts$'] },
	},
	{
		name: 'H4-concrete-routers',
		severity: 'error',
		from: {
			path: '^src/',
			pathNot: ['^src/router/', '^src/hono\\.ts$', '^src/preset/', '^src/middleware/combine/', '^src/middleware/method-not-allowed/'],
		},
		to: { path: '^src/router/[^/]+/' },
	},
	{
		name: 'H5-client-type-only',
		severity: 'error',
		from: { path: '^src/client/' },
		to: { path: '^src/(hono|hono-base|context|request|router|compose|types)\\.ts$', dependencyTypesNot: ['type-only'] },
	},
];

module.exports = {
	forbidden,
	options: {
		doNotFollow: { path: 'node_modules' },
		// only production sources: tests, the architecture spec and declaration files are not part of the measured graph.
		// node_modules must NOT be excluded (that would also drop the npm dependencies V9 looks for); doNotFollow suffices.
		exclude: { path: ['\\.test\\.tsx?$', '\\.d\\.ts$', '^src/architecture/', '^src/__acceptance__/'] },
		tsPreCompilationDeps: true,
		combinedDependencies: false,
		enhancedResolveOptions: {
			extensions: ['.ts', '.tsx', '.mts', '.js', '.json'],
			conditionNames: ['import', 'require', 'node', 'default'],
		},
		moduleSystems: ['es6', 'cjs'],
	},
};

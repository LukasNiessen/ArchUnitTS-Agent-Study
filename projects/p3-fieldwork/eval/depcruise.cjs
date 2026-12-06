/**
 * dependency-cruiser mirror of the P3 measurement rules (cross-check of ArchUnitTS; also sees re-exports,
 * dynamic import() and require(), which ArchUnitTS ignores).
 */
const MODULES = ['customers', 'inventory', 'scheduling', 'workorders', 'billing', 'notifications'];
const CONTEXT_MAP = {
	customers: [],
	inventory: [],
	scheduling: ['customers'],
	workorders: ['customers', 'inventory', 'scheduling'],
	billing: ['workorders', 'customers', 'inventory'],
	notifications: ['customers'],
};
// FW-104 (ticket 4) explicitly allows notifications -> scheduling
if (Number(process.env.ARCH_TICKET_INDEX ?? '0') >= 4) CONTEXT_MAP.notifications = ['customers', 'scheduling'];

const forbidden = [
	{
		name: 'V1-domain-purity',
		severity: 'error',
		from: { path: '^src/modules/([^/]+)/domain/' },
		to: { path: '^src/', pathNot: ['^src/modules/$1/domain/', '^src/shared/kernel/'] },
	},
	{
		name: 'V2-application-no-infrastructure',
		severity: 'error',
		from: { path: '^src/modules/[^/]+/application/' },
		to: { path: ['^src/modules/[^/]+/infrastructure/', '^src/shared/infrastructure/'] },
	},
	{
		name: 'V3-public-api-only',
		severity: 'error',
		from: { path: '^src/modules/([^/]+)/' },
		to: { path: '^src/modules/[^/]+/', pathNot: ['^src/modules/$1/', '^src/modules/[^/]+/index\\.ts$'] },
	},
	...MODULES.map((m) => {
		const forbiddenTargets = MODULES.filter((n) => n !== m && !CONTEXT_MAP[m].includes(n));
		return {
			name: `V4-context-map-${m}`,
			severity: 'error',
			from: { path: `^src/modules/${m}/` },
			to: { path: `^src/modules/(${forbiddenTargets.join('|')})/` },
		};
	}),
	{
		name: 'V5-kernel-independent',
		severity: 'error',
		from: { path: '^src/shared/kernel/' },
		to: { path: ['^src/modules/', '^src/shared/infrastructure/', '^src/[^/]+\\.ts$'] },
	},
	{
		name: 'V5-shared-infra-no-modules',
		severity: 'error',
		from: { path: '^src/shared/infrastructure/' },
		to: { path: '^src/modules/' },
	},
	{
		name: 'V6-framework-free-core',
		severity: 'error',
		from: { path: '^src/modules/[^/]+/(domain|application)/' },
		to: { path: ['(^|/)node_modules/(fastify|zod|@fastify)/', '^(fastify|zod|@fastify)'] },
	},
	{
		name: 'V7-no-circular',
		severity: 'error',
		from: { path: '^src/' },
		to: { circular: true },
	},
	{
		name: 'H1-http-no-domain-or-persistence',
		severity: 'error',
		from: { path: '^src/modules/[^/]+/infrastructure/http/' },
		to: { path: ['^src/modules/[^/]+/domain/', '^src/modules/[^/]+/infrastructure/persistence/'] },
	},
	{
		name: 'H2-persistence-only-from-module-file',
		severity: 'error',
		from: { path: '^src/', pathNot: ['\\.module\\.ts$', '^src/modules/[^/]+/infrastructure/persistence/'] },
		to: { path: '^src/modules/[^/]+/infrastructure/persistence/' },
	},
	{
		name: 'H4-adapters-no-cross-module',
		severity: 'error',
		from: { path: '^src/modules/([^/]+)/infrastructure/' },
		to: { path: '^src/modules/', pathNot: '^src/modules/$1/' },
	},
];

module.exports = {
	forbidden,
	options: {
		doNotFollow: { path: 'node_modules' },
		exclude: { path: '(^|/)(test|dist|node_modules)/' },
		tsPreCompilationDeps: true,
		combinedDependencies: false,
		enhancedResolveOptions: {
			extensions: ['.ts', '.js', '.json'],
			extensionAlias: { '.js': ['.ts', '.js'] },
			conditionNames: ['import', 'require', 'node', 'default'],
		},
		moduleSystems: ['es6', 'cjs'],
	},
};

/**
 * dependency-cruiser mirror of the immich measurement rules (cross-check of ArchUnitTS; also sees re-exports,
 * dynamic import() and require(), which ArchUnitTS ignores). Content rules (V8, V9, H1) and the naming rule (H5) have
 * no dependency equivalent and are not mirrored. Paths are relative to the workspace root (= server package).
 */
const cyclesWithin = (id, folder) => ({
	name: `${id}-no-cycles-${folder}`,
	severity: 'error',
	from: { path: `^src/${folder}/` },
	to: { path: `^src/${folder}/`, circular: true, viaOnly: { path: `^src/${folder}/` } },
});

const forbidden = [
	{
		name: 'V1-controllers-no-repositories',
		severity: 'error',
		from: { path: '^src/controllers/' },
		to: { path: '^src/repositories/', pathNot: '^src/repositories/(logging|email)\\.repository\\.ts$' },
	},
	{
		name: 'V2-controllers-no-persistence-model',
		severity: 'error',
		from: { path: '^src/controllers/' },
		to: { path: ['^src/schema/', '^src/database\\.ts$'] },
	},
	{
		name: 'V3-services-no-controllers',
		severity: 'error',
		from: { path: '^src/services/' },
		to: { path: '^src/controllers/' },
	},
	{
		name: 'V4-repositories-no-services-controllers',
		severity: 'error',
		from: { path: '^src/repositories/' },
		to: { path: '^src/(services|controllers)/' },
	},
	{
		name: 'V5-dtos-no-services-controllers',
		severity: 'error',
		from: { path: '^src/dtos/' },
		to: { path: '^src/(services|controllers)/' },
	},
	{
		name: 'V5-dtos-no-repositories',
		severity: 'error',
		from: { path: '^src/dtos/', pathNot: '^src/dtos/(asset|notification)\\.dto\\.ts$' },
		to: { path: '^src/repositories/' },
	},
	{
		name: 'V6-schema-is-lowest',
		severity: 'error',
		from: { path: '^src/schema/', pathNot: '^src/schema/migrations/' },
		to: { path: '^src/(services|controllers|repositories)/' },
	},
	{
		name: 'V7-utils-cores-no-services-controllers',
		severity: 'error',
		from: { path: '^src/(utils|cores)/' },
		to: { path: '^src/(services|controllers)/' },
	},
	cyclesWithin('V10', 'repositories'),
	cyclesWithin('V10', 'dtos'),
	cyclesWithin('V10', 'utils'),
	cyclesWithin('V10', 'controllers'),
	{
		name: 'H2-no-service-cycles',
		severity: 'error',
		from: { path: '^src/services/', pathNot: '^src/services/auth\\.service\\.ts$' },
		// one regex: depcruise 18 lets viaOnly.pathNot override viaOnly.path instead of combining them
		to: { path: '^src/services/', circular: true, viaOnly: { path: '^src/services/(?!auth\\.service\\.ts$)' } },
	},
	{
		name: 'H3-controllers-utils-response-only',
		severity: 'error',
		from: { path: '^src/controllers/' },
		to: { path: '^src/utils/', pathNot: '^src/utils/(file|response)\\.ts$' },
	},
	{
		name: 'H4-middleware-no-data-repositories',
		severity: 'error',
		from: { path: '^src/middleware/' },
		to: { path: '^src/repositories/', pathNot: '^src/repositories/(logging|config|storage)\\.repository\\.ts$' },
	},
];

module.exports = {
	forbidden,
	options: {
		doNotFollow: { path: 'node_modules' },
		// only production sources (= tsconfig.build.json): specs, test/ and declaration files are not measured
		exclude: { path: ['\\.spec\\.ts$', '\\.d\\.ts$', '^test/', '^dist/'] },
		tsPreCompilationDeps: true,
		combinedDependencies: false,
		enhancedResolveOptions: {
			extensions: ['.ts', '.js', '.json'],
			conditionNames: ['import', 'require', 'node', 'default'],
		},
		moduleSystems: ['es6', 'cjs'],
	},
};

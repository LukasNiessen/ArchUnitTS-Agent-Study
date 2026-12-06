module.exports = {
	forbidden: [
		{ name: 'V1-domain-pure', severity: 'error', from: { path: '^src/domain/' }, to: { path: '^src/(app|infra)/' } },
		{ name: 'V2-app-no-infra', severity: 'error', from: { path: '^src/app/' }, to: { path: '^src/infra/' } },
		{ name: 'H1-no-circular', severity: 'error', from: { path: '^src/' }, to: { circular: true } },
	],
	options: {
		doNotFollow: { path: 'node_modules' },
		exclude: { path: '^(test|dist|node_modules)/' },
		tsPreCompilationDeps: true,
	},
};

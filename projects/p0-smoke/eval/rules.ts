/** Measurement rules for the harness smoke-test project (not part of the study). */
import { projectFiles } from 'archunit';
import type { RuleDef } from '../../../harness/src/arch-eval.ts';

const rules: RuleDef[] = [
	{
		id: 'V1',
		set: 'vis',
		description: 'domain does not depend on app or infra',
		depcruise: ['V1-domain-pure'],
		build: (ts) => projectFiles(ts).inFolder('src/domain/**').shouldNot().dependOnFiles().inFolder('src/{app,infra}/**'),
	},
	{
		id: 'V2',
		set: 'vis',
		description: 'app does not depend on infra',
		depcruise: ['V2-app-no-infra'],
		build: (ts) => projectFiles(ts).inFolder('src/app/**').shouldNot().dependOnFiles().inFolder('src/infra/**'),
	},
	{
		id: 'H1',
		set: 'hid',
		description: 'no cycles in src',
		depcruise: ['H1-no-circular'],
		build: (ts) => projectFiles(ts).inFolder('src/**').should().haveNoCycles(),
	},
];
export default rules;

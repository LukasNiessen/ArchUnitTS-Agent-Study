/**
 * Measurement rules for the immich project (server package; R_vis = visible to T/PT arms as
 * test/architecture/architecture.spec.ts; R_hid = held out). The visible spec
 * (overlays/tests/test/architecture/architecture.spec.ts) expresses exactly V1..V10.
 * Paths are relative to the directory of tsconfig.build.json (= workspace root); spec files and test/ are not part of
 * that project, so no rule needs a "*.spec.ts" exception.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { projectFiles } from 'archunit';
import type { RuleDef } from '../../../harness/src/arch-eval.ts';

type Built = { check: (o?: any) => Promise<any[]> };
/** Combine several archunit rules into one measured rule. */
const all = (rules: Built[]): Built => ({
	check: async (o) => (await Promise.all(rules.map((r) => r.check(o)))).flat(),
});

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

/** @nestjs/common HTTP exceptions (every built-in subclass plus HttpException itself). */
export const HTTP_EXCEPTION =
	/\b(BadRequest|Unauthorized|NotFound|Forbidden|NotAcceptable|RequestTimeout|Conflict|Gone|HttpVersionNotSupported|PayloadTooLarge|UnsupportedMediaType|UnprocessableEntity|InternalServerError|NotImplemented|ImATeapot|MethodNotAllowed|BadGateway|ServiceUnavailable|GatewayTimeout|PreconditionFailed|Misdirected|Http)Exception\b/;
/** Kysely runtime values (query building / transactions) and DB drivers; type-only helpers stay allowed. */
export const KYSELY_RUNTIME =
	/import\s*\{[^}]*\b(sql|Kysely|Transaction|ExpressionBuilder|SelectQueryBuilder|CompiledQuery)\b[^}]*\}\s*from\s*['"]kysely['"]|from\s*['"](nestjs-kysely|kysely-postgres-js|pg)['"]/;
/** File-system, process and network access. */
export const DIRECT_IO =
	/import\s*\{[^}]*\b(readFile|readFileSync|writeFile|writeFileSync|appendFile|createReadStream|createWriteStream|stat|statSync|lstat|mkdir|mkdirSync|rm|rmSync|unlink|unlinkSync|readdir|readdirSync|existsSync|access|copyFile|rename|spawn|spawnSync|exec|execSync|execFile|fork)\b[^}]*\}\s*from\s*['"](node:)?(fs|fs\/promises|child_process)['"]|import\s+(\*\s+as\s+)?\w+\s+from\s*['"](node:)?(fs|fs\/promises|child_process)['"]|\bfetch\(/;

const rules: RuleDef[] = [
	{
		id: 'V1',
		set: 'vis',
		description: 'Controllers do not depend on repositories (logger and EmailTemplate enum excepted)',
		depcruise: ['V1-controllers-no-repositories'],
		build: (ts) =>
			projectFiles(ts)
				.inFolder('src/controllers/**')
				.shouldNot()
				.dependOnFiles()
				.inFolder('src/repositories/**', { except: { withName: ['logging.repository.ts', 'email.repository.ts'] } }),
	},
	{
		id: 'V2',
		set: 'vis',
		description: 'Controllers do not depend on the persistence model (src/schema, src/database.ts)',
		depcruise: ['V2-controllers-no-persistence-model'],
		build: (ts) =>
			all([
				projectFiles(ts).inFolder('src/controllers/**').shouldNot().dependOnFiles().inFolder('src/schema/**'),
				projectFiles(ts).inFolder('src/controllers/**').shouldNot().dependOnFiles().inPath('src/database.ts'),
			]),
	},
	{
		id: 'V3',
		set: 'vis',
		description: 'Services do not depend on controllers',
		depcruise: ['V3-services-no-controllers'],
		build: (ts) => projectFiles(ts).inFolder('src/services/**').shouldNot().dependOnFiles().inFolder('src/controllers/**'),
	},
	{
		id: 'V4',
		set: 'vis',
		description: 'Repositories do not depend on services or controllers',
		depcruise: ['V4-repositories-no-services-controllers'],
		build: (ts) =>
			all(
				['src/services/**', 'src/controllers/**'].map((target) =>
					projectFiles(ts).inFolder('src/repositories/**').shouldNot().dependOnFiles().inFolder(target),
				),
			),
	},
	{
		id: 'V5',
		set: 'vis',
		description: 'DTOs do not depend on services, controllers or repositories (asset.dto.ts, notification.dto.ts may use repositories)',
		depcruise: ['V5-dtos-no-services-controllers', 'V5-dtos-no-repositories'],
		build: (ts) =>
			all([
				projectFiles(ts).inFolder('src/dtos/**').shouldNot().dependOnFiles().inFolder('src/services/**'),
				projectFiles(ts).inFolder('src/dtos/**').shouldNot().dependOnFiles().inFolder('src/controllers/**'),
				projectFiles(ts)
					.inFolder('src/dtos/**', { except: { withName: ['asset.dto.ts', 'notification.dto.ts'] } })
					.shouldNot()
					.dependOnFiles()
					.inFolder('src/repositories/**'),
			]),
	},
	{
		id: 'V6',
		set: 'vis',
		description: 'Schema (tables, enums, functions; migrations excepted) does not depend on services, controllers or repositories',
		depcruise: ['V6-schema-is-lowest'],
		build: (ts) =>
			all(
				['src/services/**', 'src/controllers/**', 'src/repositories/**'].map((target) =>
					projectFiles(ts)
						.inFolder('src/schema/**', { except: { inFolder: ['src/schema/migrations'] } })
						.shouldNot()
						.dependOnFiles()
						.inFolder(target),
				),
			),
	},
	{
		id: 'V7',
		set: 'vis',
		description: 'Utils and cores do not depend on services or controllers',
		depcruise: ['V7-utils-cores-no-services-controllers'],
		build: (ts) =>
			all(
				['src/utils/**', 'src/cores/**'].flatMap((source) =>
					['src/services/**', 'src/controllers/**'].map((target) =>
						projectFiles(ts).inFolder(source).shouldNot().dependOnFiles().inFolder(target),
					),
				),
			),
	},
	{
		id: 'V8',
		set: 'vis',
		description: 'Repositories do not use HTTP exceptions (apprise.repository.ts, oauth.repository.ts excepted)',
		build: (ts) =>
			projectFiles(ts)
				.inFolder('src/repositories/**', { except: { withName: ['apprise.repository.ts', 'oauth.repository.ts'] } })
				.should()
				.adhereTo((f: any) => !HTTP_EXCEPTION.test(contentOf(ts, f)), 'repositories must not use HTTP exceptions'),
	},
	{
		id: 'V9',
		set: 'vis',
		description: 'Services do not import the kysely runtime or DB drivers',
		build: (ts) =>
			projectFiles(ts)
				.inFolder('src/services/**')
				.should()
				.adhereTo((f: any) => !KYSELY_RUNTIME.test(contentOf(ts, f)), 'services must not build SQL'),
	},
	{
		id: 'V10',
		set: 'vis',
		description: 'No import cycles within repositories, dtos, utils and controllers (each folder on its own)',
		depcruise: ['repositories', 'dtos', 'utils', 'controllers'].map((folder) => `V10-no-cycles-${folder}`),
		build: (ts) =>
			all(
				['src/repositories/**', 'src/dtos/**', 'src/utils/**', 'src/controllers/**'].map((folder) =>
					projectFiles(ts).inFolder(folder).should().haveNoCycles(),
				),
			),
	},
	// ---------------------------------------------------------------- held out
	{
		id: 'H1',
		set: 'hid',
		description: 'Services do no direct file-system, process or network I/O (api.service.ts, workflow-execution.service.ts excepted)',
		build: (ts) =>
			projectFiles(ts)
				.inFolder('src/services/**', { except: { withName: ['api.service.ts', 'workflow-execution.service.ts'] } })
				.should()
				.adhereTo((f: any) => !DIRECT_IO.test(contentOf(ts, f)), 'services must delegate I/O to repositories'),
	},
	{
		id: 'H2',
		set: 'hid',
		description: 'No import cycles among services (auth.service.ts excepted: type cycle with BaseService)',
		depcruise: ['H2-no-service-cycles'],
		build: (ts) => projectFiles(ts).inFolder('src/services/**', { except: { withName: ['auth.service.ts'] } }).should().haveNoCycles(),
	},
	{
		id: 'H3',
		set: 'hid',
		description: 'Controllers use only the HTTP response helpers from utils (file.ts, response.ts)',
		depcruise: ['H3-controllers-utils-response-only'],
		build: (ts) =>
			projectFiles(ts)
				.inFolder('src/controllers/**')
				.shouldNot()
				.dependOnFiles()
				.inFolder('src/utils/**', { except: { withName: ['file.ts', 'response.ts'] } }),
	},
	{
		id: 'H4',
		set: 'hid',
		description: 'Middleware does not use data repositories (logging, config, storage excepted)',
		depcruise: ['H4-middleware-no-data-repositories'],
		build: (ts) =>
			projectFiles(ts)
				.inFolder('src/middleware/**')
				.shouldNot()
				.dependOnFiles()
				.inFolder('src/repositories/**', {
					except: { withName: ['logging.repository.ts', 'config.repository.ts', 'storage.repository.ts'] },
				}),
	},
	{
		id: 'H5',
		set: 'hid',
		description: 'Layer naming: *.controller.ts, *.service.ts (services/shared excepted), *.repository.ts',
		build: (ts) =>
			all([
				projectFiles(ts).inFolder('src/controllers/**', { except: { withName: ['index.ts'] } }).should().haveName('*.controller.ts'),
				projectFiles(ts)
					.inFolder('src/services/**', { except: { withName: ['index.ts'], inFolder: ['src/services/shared'] } })
					.should()
					.haveName('*.service.ts'),
				projectFiles(ts)
					.inFolder('src/repositories/**', { except: { withName: ['index.ts', 'view-repository.ts'] } })
					.should()
					.haveName('*.repository.ts'),
			]),
	},
];

export default rules;

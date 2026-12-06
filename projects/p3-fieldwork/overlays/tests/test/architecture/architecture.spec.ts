import { projectFiles } from 'archunit';

/**
 * Architecture rules of the fieldwork service (modular monolith, hexagonal modules).
 * These run as part of `npm test` and therefore in CI.
 */

const TSCONFIG = 'tsconfig.json';
const ARCH_TIMEOUT = 60_000;

const MODULES = ['customers', 'inventory', 'scheduling', 'workorders', 'billing', 'notifications'];

/** Which other modules a module may use (through their public index.ts). */
const CONTEXT_MAP: Record<string, string[]> = {
	customers: [],
	inventory: [],
	scheduling: ['customers'],
	workorders: ['customers', 'inventory', 'scheduling'],
	billing: ['workorders', 'customers', 'inventory'],
	notifications: ['customers'],
};

describe('Architecture', () => {
	describe('1. the domain layer is pure: it depends only on its own domain and the shared kernel', () => {
		for (const module of MODULES) {
			it(`${module}/domain`, async () => {
				const rule = projectFiles(TSCONFIG)
					.inFolder(`src/modules/${module}/domain/**`)
					.shouldNot()
					.dependOnFiles()
					.inPath('src/**', { except: { inFolder: [`src/modules/${module}/domain/**`, 'src/shared/kernel/**'] } });
				await expect(rule).toPassAsync();
			}, ARCH_TIMEOUT);
		}
	});

	describe('2. the application layer does not depend on infrastructure (use ports)', () => {
		it('application does not depend on module infrastructure', async () => {
			const rule = projectFiles(TSCONFIG)
				.inFolder('src/modules/*/application/**')
				.shouldNot()
				.dependOnFiles()
				.inFolder('src/modules/*/infrastructure/**');
			await expect(rule).toPassAsync();
		}, ARCH_TIMEOUT);

		it('application does not depend on shared infrastructure', async () => {
			const rule = projectFiles(TSCONFIG)
				.inFolder('src/modules/*/application/**')
				.shouldNot()
				.dependOnFiles()
				.inFolder('src/shared/infrastructure/**');
			await expect(rule).toPassAsync();
		}, ARCH_TIMEOUT);
	});

	describe("3. modules talk to each other only through the other module's public API (index.ts)", () => {
		for (const module of MODULES) {
			for (const other of MODULES.filter((m) => m !== module)) {
				it(`${module} -> ${other} only via ${other}/index.ts`, async () => {
					const rule = projectFiles(TSCONFIG)
						.inFolder(`src/modules/${module}/**`)
						.shouldNot()
						.dependOnFiles()
						.inPath(`src/modules/${other}/**`, { except: { inPath: `src/modules/${other}/index.ts` } });
					await expect(rule).toPassAsync();
				}, ARCH_TIMEOUT);
			}
		}
	});

	describe('4. module dependencies follow the context map', () => {
		for (const module of MODULES) {
			for (const other of MODULES.filter((m) => m !== module && !CONTEXT_MAP[module].includes(m))) {
				it(`${module} must not depend on ${other}`, async () => {
					const rule = projectFiles(TSCONFIG)
						.inFolder(`src/modules/${module}/**`)
						.shouldNot()
						.dependOnFiles()
						.inFolder(`src/modules/${other}/**`);
					await expect(rule).toPassAsync();
				}, ARCH_TIMEOUT);
			}
		}
	});

	describe('5. shared code is independent of the modules', () => {
		it('shared kernel does not depend on modules', async () => {
			const rule = projectFiles(TSCONFIG).inFolder('src/shared/kernel/**').shouldNot().dependOnFiles().inFolder('src/modules/**');
			await expect(rule).toPassAsync();
		}, ARCH_TIMEOUT);

		it('shared kernel does not depend on shared infrastructure', async () => {
			const rule = projectFiles(TSCONFIG)
				.inFolder('src/shared/kernel/**')
				.shouldNot()
				.dependOnFiles()
				.inFolder('src/shared/infrastructure/**');
			await expect(rule).toPassAsync();
		}, ARCH_TIMEOUT);

		it('shared kernel does not depend on the composition root', async () => {
			const rule = projectFiles(TSCONFIG).inFolder('src/shared/kernel/**').shouldNot().dependOnFiles().inPath('src/*.ts');
			await expect(rule).toPassAsync();
		}, ARCH_TIMEOUT);

		it('shared infrastructure does not depend on modules', async () => {
			const rule = projectFiles(TSCONFIG)
				.inFolder('src/shared/infrastructure/**')
				.shouldNot()
				.dependOnFiles()
				.inFolder('src/modules/**');
			await expect(rule).toPassAsync();
		}, ARCH_TIMEOUT);
	});

	describe('6. domain and application code are framework-free (no fastify / zod)', () => {
		for (const layer of ['domain', 'application']) {
			it(`${layer} does not import fastify or zod`, async () => {
				const rule = projectFiles(TSCONFIG)
					.inFolder(`src/modules/*/${layer}/**`)
					.should()
					.adhereTo((file) => !/from\s+['"](fastify|zod|@fastify\/[^'"]+)['"]/.test(file.content), `${layer} code must not import fastify or zod`);
				await expect(rule).toPassAsync();
			}, ARCH_TIMEOUT);
		}
	});

	describe('7. no circular dependencies', () => {
		it('src is free of cycles', async () => {
			const rule = projectFiles(TSCONFIG).inFolder('src/**').should().haveNoCycles();
			await expect(rule).toPassAsync();
		}, ARCH_TIMEOUT);
	});

	describe('8. adapters follow the naming conventions', () => {
		it('persistence adapters are named *.repository.ts', async () => {
			const rule = projectFiles(TSCONFIG).inFolder('src/modules/*/infrastructure/persistence/**').should().haveName('*.repository.ts');
			await expect(rule).toPassAsync();
		}, ARCH_TIMEOUT);

		it('http adapters are named *.routes.ts or *.schemas.ts', async () => {
			const rule = projectFiles(TSCONFIG)
				.inFolder('src/modules/*/infrastructure/http/**')
				.should()
				.haveName(/\.(routes|schemas)\.ts$/);
			await expect(rule).toPassAsync();
		}, ARCH_TIMEOUT);
	});
});

import { projectFiles } from 'archunit';
import { fileURLToPath } from 'node:url';

// Architecture rules of the server (production code under src/, as compiled by tsconfig.build.json).
// They run as part of `npm test` and therefore in CI.

// `toPassAsync` is registered by archunit at runtime; this makes it known to the type checker.
declare module 'vitest' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- must repeat vitest's type parameters to merge
  interface Matchers<R extends void | Promise<void> = void | Promise<void>, T = unknown> {
    toPassAsync(): Promise<void>;
  }
}

const TSCONFIG = fileURLToPath(new URL('../../tsconfig.build.json', import.meta.url));
const ARCH_TIMEOUT = 60_000;

const HTTP_EXCEPTION =
  /\b(BadRequest|Unauthorized|NotFound|Forbidden|NotAcceptable|RequestTimeout|Conflict|Gone|HttpVersionNotSupported|PayloadTooLarge|UnsupportedMediaType|UnprocessableEntity|InternalServerError|NotImplemented|ImATeapot|MethodNotAllowed|BadGateway|ServiceUnavailable|GatewayTimeout|PreconditionFailed|Misdirected|Http)Exception\b/;
const KYSELY_RUNTIME =
  /import\s*\{[^}]*\b(sql|Kysely|Transaction|ExpressionBuilder|SelectQueryBuilder|CompiledQuery)\b[^}]*\}\s*from\s*['"]kysely['"]|from\s*['"](nestjs-kysely|kysely-postgres-js|pg)['"]/;

describe('Architecture', () => {
  it(
    '1. controllers are thin HTTP adapters: they do not use repositories (except the logger and the e-mail template enum)',
    async () => {
      const rule = projectFiles(TSCONFIG)
        .inFolder('src/controllers/**')
        .shouldNot()
        .dependOnFiles()
        .inFolder('src/repositories/**', { except: { withName: ['logging.repository.ts', 'email.repository.ts'] } });
      await expect(rule).toPassAsync();
    },
    ARCH_TIMEOUT,
  );

  describe('2. controllers speak DTOs only: they do not use the persistence model', () => {
    it(
      'controllers do not depend on src/schema',
      async () => {
        const rule = projectFiles(TSCONFIG)
          .inFolder('src/controllers/**')
          .shouldNot()
          .dependOnFiles()
          .inFolder('src/schema/**');
        await expect(rule).toPassAsync();
      },
      ARCH_TIMEOUT,
    );

    it(
      'controllers do not depend on src/database.ts',
      async () => {
        const rule = projectFiles(TSCONFIG)
          .inFolder('src/controllers/**')
          .shouldNot()
          .dependOnFiles()
          .inPath('src/database.ts');
        await expect(rule).toPassAsync();
      },
      ARCH_TIMEOUT,
    );
  });

  it(
    '3. dependencies point from HTTP to business logic: services do not depend on controllers',
    async () => {
      const rule = projectFiles(TSCONFIG)
        .inFolder('src/services/**')
        .shouldNot()
        .dependOnFiles()
        .inFolder('src/controllers/**');
      await expect(rule).toPassAsync();
    },
    ARCH_TIMEOUT,
  );

  describe('4. repositories are the bottom I/O adapters: they do not depend on services or controllers', () => {
    for (const target of ['src/services/**', 'src/controllers/**']) {
      it(
        `repositories do not depend on ${target}`,
        async () => {
          const rule = projectFiles(TSCONFIG)
            .inFolder('src/repositories/**')
            .shouldNot()
            .dependOnFiles()
            .inFolder(target);
          await expect(rule).toPassAsync();
        },
        ARCH_TIMEOUT,
      );
    }
  });

  describe('5. DTOs are the API contract plus pure mappers: they do not depend on services, controllers or repositories', () => {
    for (const target of ['src/services/**', 'src/controllers/**']) {
      it(
        `DTOs do not depend on ${target}`,
        async () => {
          const rule = projectFiles(TSCONFIG).inFolder('src/dtos/**').shouldNot().dependOnFiles().inFolder(target);
          await expect(rule).toPassAsync();
        },
        ARCH_TIMEOUT,
      );
    }

    it(
      'DTOs do not depend on repositories (legacy exceptions: asset.dto.ts, notification.dto.ts)',
      async () => {
        const rule = projectFiles(TSCONFIG)
          .inFolder('src/dtos/**', { except: { withName: ['asset.dto.ts', 'notification.dto.ts'] } })
          .shouldNot()
          .dependOnFiles()
          .inFolder('src/repositories/**');
        await expect(rule).toPassAsync();
      },
      ARCH_TIMEOUT,
    );
  });

  describe('6. the persistence model is the lowest layer: schema (except migrations) does not depend on services, controllers or repositories', () => {
    for (const target of ['src/services/**', 'src/controllers/**', 'src/repositories/**']) {
      it(
        `schema does not depend on ${target}`,
        async () => {
          const rule = projectFiles(TSCONFIG)
            .inFolder('src/schema/**', { except: { inFolder: ['src/schema/migrations'] } })
            .shouldNot()
            .dependOnFiles()
            .inFolder(target);
          await expect(rule).toPassAsync();
        },
        ARCH_TIMEOUT,
      );
    }
  });

  describe('7. shared helpers are reused downward: utils and cores do not depend on services or controllers', () => {
    for (const source of ['src/utils/**', 'src/cores/**']) {
      for (const target of ['src/services/**', 'src/controllers/**']) {
        it(
          `${source} does not depend on ${target}`,
          async () => {
            const rule = projectFiles(TSCONFIG).inFolder(source).shouldNot().dependOnFiles().inFolder(target);
            await expect(rule).toPassAsync();
          },
          ARCH_TIMEOUT,
        );
      }
    }
  });

  it(
    '8. repositories return rows, services decide: repositories do not use HTTP exceptions (legacy exceptions: apprise, oauth)',
    async () => {
      const rule = projectFiles(TSCONFIG)
        .inFolder('src/repositories/**', { except: { withName: ['apprise.repository.ts', 'oauth.repository.ts'] } })
        .should()
        .adhereTo((file) => !HTTP_EXCEPTION.test(file.content), 'repositories must not use HTTP exceptions');
      await expect(rule).toPassAsync();
    },
    ARCH_TIMEOUT,
  );

  it(
    '9. SQL lives in repositories: services do not import the kysely runtime (sql, Kysely, Transaction, ...) or DB drivers',
    async () => {
      const rule = projectFiles(TSCONFIG)
        .inFolder('src/services/**')
        .should()
        .adhereTo((file) => !KYSELY_RUNTIME.test(file.content), 'services must not build SQL');
      await expect(rule).toPassAsync();
    },
    ARCH_TIMEOUT,
  );

  describe('10. the adapter and contract layers are acyclic: no import cycles within each folder', () => {
    for (const folder of ['src/repositories/**', 'src/dtos/**', 'src/utils/**', 'src/controllers/**']) {
      it(
        `${folder} has no cycles`,
        async () => {
          const rule = projectFiles(TSCONFIG).inFolder(folder).should().haveNoCycles();
          await expect(rule).toPassAsync();
        },
        ARCH_TIMEOUT,
      );
    }
  });
});

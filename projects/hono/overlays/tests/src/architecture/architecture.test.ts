import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { projectFiles } from 'archunit'

/**
 * Architecture rules for the hono source tree.
 * They run as part of `npm test` and therefore in CI.
 */

// `toPassAsync` is registered by archunit at runtime; this makes it known to the type checker.
declare module 'vitest' {
  interface Matchers<R extends void | Promise<void> = void | Promise<void>, T = unknown> {
    toPassAsync(): Promise<void>
  }
}

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const TSCONFIG = `${ROOT}tsconfig.build.json`
const ARCH_TIMEOUT = 60_000

/** Root-level core files (hono.ts, hono-base.ts, context.ts, request.ts, ...) and src/request/. */
const CORE = /^src\/([^/]+\.ts|request\/.+)$/
const APP_CORE_FILES = 'context|hono|hono-base|request|compose|http-exception'

const middlewares = readdirSync(`${ROOT}src/middleware`, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)

const stripComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

const importSpecifiers = (source: string): string[] =>
  [
    ...stripComments(source).matchAll(
      /^\s*(?:import|export)\s(?:[^'"]*?\sfrom\s*)?['"]([^'"]+)['"]/gm
    ),
  ].map((match) => match[1])

describe('Architecture', () => {
  it(
    '1. the core does not depend on middleware, adapters, helpers, jsx, the validator or presets (it stays small and runtime-agnostic; helper/route is used for mounting)',
    async () => {
      const rule = projectFiles(TSCONFIG)
        .inPath(CORE)
        .shouldNot()
        .dependOnFiles()
        .inPath(/^src\/(middleware|adapter|helper|jsx|validator|preset)\//, {
          except: { inPath: 'src/helper/route/**' },
        })
      await expect(rule).toPassAsync()
    },
    ARCH_TIMEOUT
  )

  it(
    '2. nothing outside src/adapter depends on a runtime adapter (runtime-specific code is passed in by the user, e.g. getConnInfo)',
    async () => {
      const rule = projectFiles(TSCONFIG)
        .inPath('src/**', { except: { inPath: 'src/adapter/**' } })
        .shouldNot()
        .dependOnFiles()
        .inPath('src/adapter/**')
      await expect(rule).toPassAsync()
    },
    ARCH_TIMEOUT
  )

  it(
    '3. middleware is only used by adapters (core, helpers, utils, jsx, client and validator never pull in middleware)',
    async () => {
      const rule = projectFiles(TSCONFIG)
        .inPath('src/**', { except: { inPath: ['src/middleware/**', 'src/adapter/**'] } })
        .shouldNot()
        .dependOnFiles()
        .inPath('src/middleware/**')
      await expect(rule).toPassAsync()
    },
    ARCH_TIMEOUT
  )

  describe('4. each middleware is independent of all other middleware (every middleware is its own entry point; shared code belongs in utils or a helper)', () => {
    for (const middleware of middlewares) {
      it(
        `middleware/${middleware}`,
        async () => {
          const rule = projectFiles(TSCONFIG)
            .inPath(`src/middleware/${middleware}/**`)
            .shouldNot()
            .dependOnFiles()
            .inPath('src/middleware/**', {
              except: { inPath: `src/middleware/${middleware}/**` },
            })
          await expect(rule).toPassAsync()
        },
        ARCH_TIMEOUT
      )
    }
  })

  it(
    '5. routers depend only on the Router contract (src/router.ts) and utils, so they stay interchangeable',
    async () => {
      const rule = projectFiles(TSCONFIG)
        .inPath('src/router/**')
        .shouldNot()
        .dependOnFiles()
        .inPath(
          new RegExp(
            `^src/(middleware|adapter|helper|jsx|client|validator|preset)/|^src/(${APP_CORE_FILES}|types)\\.ts$`
          )
        )
      await expect(rule).toPassAsync()
    },
    ARCH_TIMEOUT
  )

  it(
    '6. utils are the foundation: they do not depend on higher-level modules (only runtime detection and the conninfo types from helpers)',
    async () => {
      const rule = projectFiles(TSCONFIG)
        .inPath('src/utils/**')
        .shouldNot()
        .dependOnFiles()
        .inPath(/^src\/(middleware|adapter|helper|jsx|client|validator|preset|router)\//, {
          except: { inPath: ['src/helper/adapter/**', 'src/helper/conninfo/**'] },
        })
      await expect(rule).toPassAsync()
    },
    ARCH_TIMEOUT
  )

  it(
    '7. helpers are building blocks for middleware and adapters, not consumers of them',
    async () => {
      const rule = projectFiles(TSCONFIG)
        .inPath('src/helper/**')
        .shouldNot()
        .dependOnFiles()
        .inPath(/^src\/(middleware|adapter|validator|preset)\//)
      await expect(rule).toPassAsync()
    },
    ARCH_TIMEOUT
  )

  it(
    '8. jsx is independent of the HTTP server (hono/jsx and hono/jsx/dom also run in the browser)',
    async () => {
      const rule = projectFiles(TSCONFIG)
        .inPath('src/jsx/**')
        .shouldNot()
        .dependOnFiles()
        .inPath(
          new RegExp(
            `^src/(middleware|adapter|client|validator|router|preset)/|^src/(${APP_CORE_FILES})\\.ts$`
          )
        )
      await expect(rule).toPassAsync()
    },
    ARCH_TIMEOUT
  )

  it(
    '9. hono has zero runtime dependencies: source files import only relative paths and node: builtins',
    async () => {
      const rule = projectFiles(TSCONFIG)
        .inPath('src/**')
        .should()
        .adhereTo(
          (file) =>
            importSpecifiers(file.content).every(
              (specifier) => specifier.startsWith('.') || specifier.startsWith('node:')
            ),
          'must not import npm packages (hono has zero runtime dependencies)'
        )
      await expect(rule).toPassAsync()
    },
    ARCH_TIMEOUT
  )

  it(
    '10. middleware, routers, utils, the validator and the client are free of import cycles',
    async () => {
      const rule = projectFiles(TSCONFIG)
        .inPath(/^src\/(middleware|router|utils|validator|client)\//)
        .should()
        .haveNoCycles()
      await expect(rule).toPassAsync()
    },
    ARCH_TIMEOUT
  )
})

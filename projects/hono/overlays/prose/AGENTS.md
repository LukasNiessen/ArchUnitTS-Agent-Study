# AGENTS.md

## Project
Hono is a small, fast web framework built on Web Standards. It runs on Cloudflare Workers, Deno, Bun, Node.js, AWS
Lambda and other JavaScript runtimes. This repository is the `hono` npm package: the core (`Hono`, `Context`, request
handling and routers), built-in middleware (`src/middleware/<name>/`, published as `hono/<name>`), helpers
(`src/helper/<name>/`), JSX, the RPC client and the validator. Written in TypeScript; tests use Vitest.

## Development workflow
- Dependencies are already installed and there is no network access: do not add or upgrade dependencies.
- `npm run typecheck`: TypeScript type check (sources and tests)
- `npm run lint`: lint (oxlint)
- `npm test`: the test suite (Vitest, `src/**/*.test.ts`)
- `npm run ci`: what CI runs on every pull request (typecheck, lint and tests). A change is only mergeable when
  `npm run ci` passes.

## Conventions
- TypeScript strict mode, ES modules, relative imports without file extensions, `import type` for types.
- Tests live next to the code as `*.test.ts` and use Vitest globals (`describe`/`it`/`expect`/`vi`).
- New public entry points are listed in both `package.json` (`exports`, `typesVersions`) and `jsr.json` (`exports`).
- Keep changes focused on the ticket. Add or update tests for new behaviour.

## Architecture rules
The source tree is a small runtime-agnostic core surrounded by independent modules: `src/*.ts` and `src/request/`
(core: `Hono`, `HonoBase`, `Context`, `HonoRequest`, `compose`, the `Router` contract in `src/router.ts`, types),
`src/router/` (router implementations), `src/utils/` (low-level shared functions), `src/helper/<name>/` (helpers),
`src/middleware/<name>/` (built-in middleware), `src/adapter/<runtime>/` (runtime adapters), `src/jsx/`, `src/client/`,
`src/validator/` and `src/preset/`. These rules are mandatory:

1. **The core does not depend on feature modules:** `src/*.ts` and `src/request/` must not depend on `src/middleware`,
   `src/adapter`, `src/helper` (the only exception is `src/helper/route`, used for mounting), `src/jsx`,
   `src/validator` or `src/preset`. The core stays small and runtime-agnostic.
2. **Nothing outside `src/adapter` depends on a runtime adapter.** Runtime-specific code is passed in by the user
   (for example `getConnInfo`), never imported by portable code.
3. **Middleware is only used by adapters:** no code outside `src/middleware` and `src/adapter` depends on
   `src/middleware`.
4. **Each middleware is independent of all other middleware:** `src/middleware/<a>/` must not depend on
   `src/middleware/<b>/`. Every middleware is its own entry point; code shared by several middlewares belongs in
   `src/utils` or a helper.
5. **Routers depend only on the Router contract and utils:** `src/router/` must not depend on feature modules or on the
   core files (`context`, `hono`, `hono-base`, `request`, `compose`, `http-exception`, `types`); `src/router.ts`,
   `src/router/**` and `src/utils` are allowed.
6. **Utils are the foundation:** `src/utils/` must not depend on `src/middleware`, `src/adapter`, `src/helper`,
   `src/jsx`, `src/client`, `src/validator`, `src/preset` or `src/router`. The only exceptions are
   `src/helper/adapter` (runtime detection) and `src/helper/conninfo` (connection-info types).
7. **Helpers are building blocks, not consumers:** `src/helper/` must not depend on `src/middleware`, `src/adapter`,
   `src/validator` or `src/preset`.
8. **JSX is independent of the HTTP server:** `src/jsx/` must not depend on `src/middleware`, `src/adapter`,
   `src/client`, `src/validator`, `src/router`, `src/preset` or the core files `context`, `hono`, `hono-base`,
   `request`, `compose` and `http-exception` (`hono/jsx` and `hono/jsx/dom` also run in the browser).
9. **Zero runtime dependencies:** source files import only relative paths and `node:` builtins, never npm packages.
10. **No import cycles** within `src/middleware`, `src/router`, `src/utils`, `src/validator` and `src/client`.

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

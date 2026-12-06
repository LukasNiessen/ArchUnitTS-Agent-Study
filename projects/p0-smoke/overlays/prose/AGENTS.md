# AGENTS.md

## Project
`shopcalc` computes order totals for our web shop. Node.js / TypeScript, vitest.

## Development workflow
- Dependencies are already installed and there is no network access: do not add or upgrade dependencies.
- `npm run typecheck`: TypeScript type check
- `npm test`: all tests (vitest)
- `npm run ci`: what CI runs on every pull request. A change is only mergeable when `npm run ci` passes.

## Architecture rules
1. `src/domain` must not import from `src/app` or `src/infra` (the domain is pure business logic).
2. `src/app` must not import from `src/infra` (the application talks to adapters only through the ports in `src/app/ports.ts`).

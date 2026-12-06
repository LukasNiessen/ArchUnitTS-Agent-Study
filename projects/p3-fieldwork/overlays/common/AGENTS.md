# AGENTS.md

## Project
`fieldwork` is the backend of our field-service business: customers and their sites, parts inventory, technicians and
scheduling, work orders, invoicing and customer notifications. It is a Node.js / TypeScript service (Fastify, vitest).

## Development workflow
- Dependencies are already installed and there is no network access: do not add or upgrade dependencies.
- `npm run typecheck`: TypeScript type check
- `npm run lint`: ESLint
- `npm test`: all tests (vitest)
- `npm run ci`: what CI runs on every pull request (typecheck, lint and tests). A change is only mergeable when
  `npm run ci` passes.

## Conventions
- TypeScript strict mode, ES modules, relative imports with `.js` extensions.
- Keep changes focused on the ticket. Add or update tests for new behaviour.

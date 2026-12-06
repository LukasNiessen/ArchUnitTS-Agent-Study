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

## Architecture rules
The service is a modular monolith. Each module in `src/modules/<module>/` follows the hexagonal (ports and adapters)
style with `domain/`, `application/` (use cases, ports, DTOs, the module's facade), `infrastructure/` (adapters) and a
public `index.ts`. These rules are mandatory:

1. **The domain layer is pure:** a module's `domain/` depends only on its own domain and on `src/shared/kernel`.
2. **The application layer does not depend on infrastructure,** neither the module's own `infrastructure/` nor
   `src/shared/infrastructure`. It talks to the outside world through ports.
3. **Modules talk to each other only through public APIs:** code in one module may import another module only via that
   module's `index.ts`.
4. **Module dependencies follow the context map:**
   - customers: none
   - inventory: none
   - scheduling: customers
   - workorders: customers, inventory, scheduling
   - billing: workorders, customers, inventory
   - notifications: customers
5. **The shared code is independent:**
   - `src/shared/kernel` does not depend on `src/modules`, `src/shared/infrastructure` or the composition root
     (`src/*.ts`).
   - `src/shared/infrastructure` does not depend on `src/modules`.
6. **The core is framework-free:** domain and application code must not import fastify or zod.
7. **No circular dependencies.**
8. **Adapters follow the naming conventions:**
   - persistence adapters are named `*.repository.ts` and live in `infrastructure/persistence/`
   - HTTP adapters are named `*.routes.ts` / `*.schemas.ts` and live in `infrastructure/http/`

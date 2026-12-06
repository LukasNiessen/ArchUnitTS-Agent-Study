# P3 "fieldwork": specification of the purpose-built study project

`fieldwork` is a field-service management backend: customers, inventory, technicians, scheduling, work orders, invoicing and notifications.
It exists so the study has one project that is **not in any model's training data**, with a clean and explicit architecture.
It should look and feel like a real, well-kept company codebase, not a toy. Aim for about 7–9k LOC of source plus about 4–5k LOC of tests.

## Tech stack (pinned)
- Node 24, TypeScript **~5.9** with `strict: true`, ESM (`"type": "module"`, `module`/`moduleResolution` `NodeNext`) and `.js` extensions in relative imports.
- Fastify 5 for HTTP. zod for request validation, used **only** in the HTTP adapters.
- vitest (latest 3.x or 4.x) with `globals: true`. ESLint 9 flat config with typescript-eslint (recommended-type-checked, light).
- npm scripts:
  - `build` runs `tsc -p tsconfig.build.json`
  - `typecheck` runs `tsc --noEmit`
  - `lint` runs `eslint .`
  - `test` runs `vitest run`
  - `ci` runs `npm run typecheck && npm run lint && npm test`
- No database. Persistence goes through in-memory repositories (Map-based) behind repository ports.
- Determinism: a `Clock` port and an `IdGenerator` port in the shared kernel. Production code never calls `Date.now()`, `new Date()` without arguments, `Math.random()` or `crypto.randomUUID()` outside `shared/infrastructure`.

## Directory layout and architecture (hexagonal modular monolith)
```
src/
  main.ts                       # starts the server (reads PORT)
  app.ts                        # composition root: buildApp(options) wires modules + routes, returns FastifyInstance
  shared/
    kernel/                     # pure, framework-free building blocks
      result.ts errors.ts money.ts ids.ts clock.ts id-generator.ts domain-event.ts event-bus.ts
      pagination.ts guards.ts date-range.ts
    infrastructure/             # technical implementations of kernel ports
      system-clock.ts fixed-clock.ts uuid-id-generator.ts sequential-id-generator.ts
      in-memory-event-bus.ts
      http/error-handler.ts http/validation.ts http/pagination-query.ts
  modules/
    <module>/
      domain/                   # entities, value objects, domain services, domain events, domain errors (pure TS)
      application/
        ports/                  # repository and gateway interfaces (the "driven" ports)
        use-cases/              # one file per command/query (e.g. register-customer.ts), returning Result<T, DomainError>
        dto/                    # plain data shapes exposed to other modules and to HTTP
        <module>-api.ts         # the module's public facade interface + implementation (calls use cases)
      infrastructure/
        persistence/            # in-memory-<thing>.repository.ts implementing the ports
        http/                   # <module>.routes.ts (Fastify plugin) + <module>.schemas.ts (zod)
        gateways/               # outbound adapters, if any
      <module>.module.ts        # wiring: create<Module>Module(deps) → { api, registerRoutes(app) }
      index.ts                  # PUBLIC API of the module: re-exports ONLY the facade type, DTO types, event types,
                                # and create<Module>Module. Everything else is module-private.
test/
  unit/<module>/…               # domain + use-case tests (in-memory adapters, FixedClock, SequentialIdGenerator)
  integration/…                 # HTTP tests via buildApp(...).inject()
  support/…                     # test helpers (buildTestApp, builders)
```

**Dependency rules.** These are the architecture. Base code must follow them strictly and consistently.
1. **Domain is pure.** `modules/*/domain` may import only its own module's domain and `shared/kernel`.
2. **Application** may import its own domain, its own application and `shared/kernel`, plus other modules **only via their `index.ts`**. It must never import infrastructure.
3. **Infrastructure** (adapters) may import its own module's application, its own domain types, `shared/kernel` and `shared/infrastructure`.
   - HTTP routes call the module's use cases or facade and map DTOs.
   - **HTTP routes never import persistence adapters** and never import domain entities. They work with DTOs only. (This last convention is held out from the visible rules: R_hid.)
4. **Cross-module access goes only through the other module's `index.ts`,** and only along the allowed context map:
   - `customers` → (none)
   - `inventory` → (none)
   - `scheduling` → `customers`
   - `workorders` → `customers`, `inventory`, `scheduling`
   - `billing` → `workorders`, `customers`, `inventory`
   - `notifications` → `customers` (it otherwise reacts only to domain events from the event bus)
5. **`shared/kernel`** imports nothing from `modules` or `shared/infrastructure`. **`shared/infrastructure`** imports nothing from `modules`.
6. **No circular dependencies.**
7. **Fastify and zod appear only in `infrastructure/http`, `shared/infrastructure/http`, `app.ts` and `main.ts`.**
8. **Naming.** Persistence adapters are `*.repository.ts` in `infrastructure/persistence/`. Routes are `*.routes.ts` in `infrastructure/http/`. Use cases are kebab-case verbs in `application/use-cases/`.
9. **Only `<module>.module.ts`** (and tests) may import a module's persistence adapters. The composition root (`app.ts`) wires modules via `index.ts`.

**Error handling.**
- Use cases return `Result<T, DomainError>` (`ok` / `err`). `DomainError` has `code` (`NOT_FOUND`, `VALIDATION`, `CONFLICT`, `INVALID_STATE`, `FORBIDDEN`), `message` and optional `details`.
- HTTP maps codes to 404 / 400 / 409 / 422 / 403 through `shared/infrastructure/http/error-handler.ts`.
- Error body: `{ error: { code, message, details? } }`.

**Money.** `Money` is a value object holding integer **cents** and a currency (always "EUR"). It supports add, subtract, multiply by a quantity, and percentage with banker's rounding. JSON form: `{ "amount": 1234, "currency": "EUR" }`, where amount is in cents.

**Events.**
- Domain events: `{ type: string, occurredAt: string (ISO), payload }`.
- The `EventBus` port supports `publish(event)` and `subscribe(type, handler)`. The in-memory implementation dispatches **synchronously, in publish order**, after the use case's state change.
- Event type names are `<module>.<past-tense>`, for example `workorders.completed`.

## Modules and behaviour

### customers
- **Customer:** id, name, email (unique, lower-cased), phone?, tier (`standard` | `premium`), createdAt.
- **Site:** id, customerId, label, address {street, city, postalCode, country}, accessNotes?.
- **Use cases:** registerCustomer, updateCustomer (name, phone), changeCustomerTier, addSite, removeSite, getCustomer, listCustomers (pagination plus `search` on name/email), getSite, listSitesForCustomer.
- **Facade `CustomersApi`:** `getCustomer(id)`, `getSite(id)`, `customerExists(id)`, `siteBelongsToCustomer(siteId, customerId)`. All return DTOs.
- **Events:** `customers.registered`, `customers.tier-changed`.
- **HTTP:** `POST /customers`, `GET /customers`, `GET /customers/:id`, `PATCH /customers/:id`, `POST /customers/:id/tier`, `POST /customers/:id/sites`, `GET /customers/:id/sites`, `DELETE /customers/:id/sites/:siteId`.

### inventory
- **Part:** sku (unique, uppercase), name, unitCost (Money), unitPrice (Money), active.
- **StockLocation:** id, name, kind (`warehouse` | `van`).
- **StockLevel** per (sku, locationId): onHand, reserved. `available = onHand - reserved`.
- **Reservation:** id, sku, locationId, qty, reference (e.g. a work-order id), status (`active` | `consumed` | `released`).
- **Use cases:** addPart, updatePartPricing, deactivatePart, createLocation, receiveStock(sku, locationId, qty), transferStock(sku, from, to, qty), reserveStock(sku, locationId, qty, reference), consumeReservation(id), releaseReservation(id), getStockLevel, listStockLevels(sku?), getPart, listParts.
- **Facade `InventoryApi`:** `getPart(sku)`, `reserve(…)`, `consume(reservationId)`, `release(reservationId)`, `getPartPrices(skus[])`.
- **Events:** `inventory.stock-low`, published when available stock drops below the part's `reorderPoint` (default 5) after a reservation or consumption.
- **HTTP:** `/parts`, `/parts/:sku`, `/locations`, `/stock` (GET with filters), `/stock/receive`, `/stock/transfer`, `/reservations`, `/reservations/:id/consume`, `/reservations/:id/release`.

### scheduling
- **Technician:** id, name, skills (set of `electrical` | `plumbing` | `hvac` | `general`), active.
- **Availability:** weekly shifts per weekday, each `{weekday 1-7, start "HH:MM", end "HH:MM"}`.
- **Appointment:** id, technicianId, workOrderRef, customerId, start, end (ISO), status (`booked` | `cancelled`).
- **Rules:**
  - Appointments must be inside the technician's availability.
  - Appointments for one technician must not overlap. Touching end == start is allowed.
  - The technician must have the required skill.
- **Use cases:** registerTechnician, updateSkills, deactivateTechnician, setAvailability, bookAppointment(technicianId, workOrderRef, customerId, start, end, requiredSkill), cancelAppointment, getAppointment, getTechnician, listTechnicians, getTechnicianSchedule(technicianId, from, to), findAvailableTechnicians(skill, start, end).
- **Facade `SchedulingApi`:** `book(…)`, `cancel(appointmentId)`, `getTechnician(id)` (returns `{id, name, skills, active}`), `findAvailableTechnicians(…)`.
- **Events:** `scheduling.appointment-booked`, `scheduling.appointment-cancelled`.
- **HTTP:** `/technicians`, `/technicians/:id`, `/technicians/:id/availability`, `/technicians/:id/schedule?from&to`, `/technicians/available?skill&start&end`, `/appointments`, `/appointments/:id/cancel`.

### workorders (central)
- **WorkOrder:** id, number (human-readable `WO-000123`, sequential), customerId, siteId, title, description, requiredSkill, priority (`low` | `normal` | `high` | `urgent`), status, appointmentId?, laborEntries[], partUsages[], notes[], createdAt, completedAt?.
- **Status lifecycle:** `open → scheduled → in_progress → completed`. `cancelled` is reachable from `open`, `scheduled` or `in_progress`. Invalid transitions return `INVALID_STATE`.
- **LaborEntry:** id, technicianId, minutes, description, loggedAt.
- **PartUsage:** id, sku, locationId, qty, reservationId, status (`reserved` | `consumed` | `released`).
- **Use cases:**
  - createWorkOrder: validates the customer and the site's ownership via CustomersApi.
  - scheduleWorkOrder: books via SchedulingApi.
  - startWork
  - logLabor: technician must be the scheduled one.
  - addPart: reserves via InventoryApi.
  - removePart: releases the reservation.
  - completeWorkOrder: consumes all reservations and requires ≥ 1 labor entry.
  - cancelWorkOrder: releases reservations and cancels the appointment.
  - addNote, getWorkOrder, listWorkOrders (filters: status, customerId, priority; pagination).
- **Facade `WorkOrdersApi`:** `getWorkOrder(id)` returns a DTO with labor entries and part usages; `getCompletedWorkOrderForBilling(id)`.
- **Events:** `workorders.created`, `workorders.scheduled`, `workorders.completed` (payload: id, customerId), `workorders.cancelled`.
- **HTTP:** `/work-orders`, `/work-orders/:id`, `/work-orders/:id/schedule`, `/work-orders/:id/start`, `/work-orders/:id/labor`, `/work-orders/:id/parts`, `/work-orders/:id/parts/:usageId` (DELETE), `/work-orders/:id/complete`, `/work-orders/:id/cancel`, `/work-orders/:id/notes`.

### billing
- **Invoice:** id, number (`INV-2026-0001`, per-year sequence), customerId, workOrderId, lines[], subtotal, discount, tax, total, status (`draft` | `issued` | `paid` | `void`), issuedAt?, dueDate?, payments[].
- **InvoiceLine:** kind (`labor` | `part`), description, quantity, unitPrice, amount.
- **PriceList** (billing's own config):
  - labor rate per skill per hour: electrical 9500, plumbing 8500, hvac 10500, general 6500 (cents).
  - premium customers get a 10% discount on labor only.
  - VAT is 19% on (subtotal − discount).
  - labor is billed per started 15 minutes.
- **On the `workorders.completed` event, billing drafts an invoice automatically:**
  - It uses WorkOrdersApi for labor and parts, InventoryApi for part prices and CustomersApi for the tier.
  - The labor rate is taken from the work order's `requiredSkill`.
- **Use cases:** draftInvoiceForWorkOrder (idempotent: one non-void invoice per work order), issueInvoice (sets issuedAt and dueDate = issuedAt + 14 days), recordPayment (partial payments allowed; the invoice becomes `paid` when fully paid; overpayment is refused), voidInvoice (only draft/issued), getInvoice, listInvoices (filters: status, customerId), getCustomerBalance (sum of open amounts).
- **Facade `BillingApi`:** `getInvoiceForWorkOrder(workOrderId)`.
- **Events:** `billing.invoice-issued`, `billing.invoice-paid`.
- **HTTP:** `/invoices`, `/invoices/:id`, `/invoices/:id/issue`, `/invoices/:id/payments`, `/invoices/:id/void`, `/customers/:id/balance`. The last one lives in billing's routes, not in customers.

### notifications
- **Subscribes to:** `workorders.scheduled`, `workorders.completed`, `billing.invoice-issued`, `inventory.stock-low`.
- **For each, it builds a message** `{id, channel: email | sms, recipient, subject, body, relatedEntity, createdAt, status: queued | sent | failed}`:
  - It uses CustomersApi for the recipient's email.
  - Stock-low messages go to a configured ops email.
- **Sending** goes through a `NotificationGateway` port.
  - The adapter `in-memory-outbox.gateway.ts` stores messages.
  - A second adapter, `console.gateway.ts`, exists for dev.
- **Customer preferences:** opt-out per channel (`/customers/:id/notification-preferences` lives in notifications' routes).
- **Use cases:** handleEvent, listMessages (filters), getPreferences, updatePreferences, retryFailed.
- **HTTP:** `/notifications/messages`, `/customers/:id/notification-preferences` (GET/PUT).

## Seeded defects (present in the base and documented here only; used by bug tickets)
- **SEED-1 (billing):** labor rounding uses `Math.floor` instead of rounding **up** to the started 15 minutes. For example, 50 min is billed as 45 instead of 60. Existing tests must not catch it (the test fixture only uses multiples of 15).
- **SEED-2 (scheduling):** the overlap check treats touching appointments (end == start) as overlapping. A back-to-back booking is wrongly refused. No existing test covers back-to-back bookings.
- **SEED-3 (scheduling performance):**
  - **Repository behaviour:** every in-memory repository (all modules, consistently) returns **deep copies** (`structuredClone`) from all find methods, so aggregates are never shared by reference. This mimics database semantics and is a deliberate, documented convention in the repository base class or helper.
  - **Appointment port:** the scheduling `AppointmentRepository` port offers only `findById`, `findAll` and `save`.
  - **The inefficiency:** `findAvailableTechnicians` (and the conflict check in `bookAppointment`) loads **all** appointments via `findAll()` **once per candidate technician** and filters them in memory. With about 300 technicians and about 3,000 appointments, `GET /technicians/available` therefore takes about 1 s or more.
  - **Concealment:** this is a natural-looking inefficiency, not an obviously silly one. No comment may hint at it.
- **Wording:** none of the seeds may be hinted at in comments, names or the README.

## Tests in the base
- **Unit tests** cover the domain (every aggregate) and use cases (happy path plus 1–2 error paths each).
- **Integration tests** cover at least one full flow through HTTP: create customer → site → technician + availability → part + stock → work order → schedule → start → labor → parts → complete → invoice drafted → issue → pay → notifications.
- `npm run ci` is green in under 30 s.

## Explicit non-goals
- No auth.
- No real DB.
- No Docker.
- No OpenAPI generation.
- No README marketing. The README has a 1-paragraph description, the commands, and the directory layout.
- The README does **not** list the architecture rules; per-arm AGENTS.md files handle that.

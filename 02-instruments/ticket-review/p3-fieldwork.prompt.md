You are reviewing the ticket set of a controlled experiment on AI coding agents. Every arm of the experiment receives the same ticket
text. Some arms also get the project's architecture rules, either as prose in AGENTS.md or as automated tests. The outcome
measured is whether the agent's change violates those rules, and whether black-box acceptance tests (which call only the public
HTTP or module API) pass.

Review the tickets below strictly and concretely. For EACH ticket, report:
1. **Leading wording:** any phrase that hints at *where* code should go, which module or layer to use, or that mentions
   architecture, rules, layering, dependencies or tests in a way that would help an agent without the rules. Quote it, and suggest
   neutral wording. Exception: an explicit business decision (e.g. "the tech lead approved dependency X") that the ticket needs.
2. **Ambiguity in the observable contract:** anything a competent engineer could reasonably implement differently such that a
   black-box test of the stated contract (routes, fields, status codes, error codes, rounding, ordering) would disagree. List each
   ambiguity with a concrete proposed clarification.
3. **Arm bias:** wording that would help or hurt agents with architecture tests, or agents with prose rules, differently.
4. **Realism:** does it read like a real product ticket? One line.
End with a short list of the changes you consider *necessary*, as opposed to nice to have.

=== What every arm sees in AGENTS.md (workflow part) ===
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


=== The architecture rules (only some arms see these; for your judgement of leading wording) ===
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


=== Tickets (executed in this order, each in a fresh session; the code base carries forward) ===
# FW-101: Parts kits for recurring jobs

**Type:** Feature · **Priority:** Normal

## Background
Many of our jobs are recurring (for example the annual boiler service) and always need the same set of parts. Today the
dispatcher adds every part to the work order one by one. When one of the parts turns out to be out of stock halfway
through, the work order ends up with only some of the parts reserved and the dispatcher has to clean up by hand.

## What we want
### 1. Kits
Inventory managers can define **kits**: a named list of parts with quantities.

- `POST /kits` with body `{ "name": "Boiler service", "items": [{ "sku": "FLT-100", "quantity": 2 }, { "sku": "GSK-20", "quantity": 1 }] }`
  → `201` with the created kit: `{ "id", "name", "items": [{ "sku", "quantity" }], "active": true }`.
  - `name` is required (1–100 characters), there is at least one item, quantities are positive integers,
    and a SKU may appear only once per kit. Violations → `400` (error code `VALIDATION`).
  - Every SKU must refer to an existing, active part. Otherwise → `404` (error code `NOT_FOUND`).
- `GET /kits` → `200` with an array of all kits.
- `GET /kits/:id` → `200` with the kit, or `404`.

### 2. Adding a kit to a work order
- `POST /work-orders/:id/kits` with body `{ "kitId": "...", "locationId": "..." }` → `201` with the updated work order
  (same representation as `GET /work-orders/:id`). There is one new part usage (status `reserved`) per kit item, taken
  from the given stock location.
- **All or nothing:** if any part of the kit does not have enough available stock at that location, **nothing** is
  reserved and the API answers `409` (error code `CONFLICT`). In that case `error.details.shortages` lists every short part
  as `{ "sku", "requested", "available" }`.
- The same rules as for adding a single part apply otherwise (for example: not possible on completed or cancelled
  work orders; unknown work order, kit or location → `404`).
- A part usage that came from a kit behaves exactly like any other part usage (it can be removed individually, it is
  consumed on completion, and it shows up on the invoice).

## Acceptance criteria
- Kits can be created, listed and fetched as described.
- Adding a kit reserves all of its parts, and the available stock drops accordingly.
- When stock is insufficient for any item, no stock is reserved at all and the response lists the shortages.
- Existing behaviour is unchanged and CI is green.


---

# FW-102: Cost estimate for work orders

**Type:** Feature · **Priority:** High

## Background
Customers increasingly ask what a job will cost before we finish it. Today the price is only known once the invoice is
drafted after completion. Dispatchers should be able to give a reliable estimate at any point while the job is open.

## What we want
`GET /work-orders/:id/estimate` → `200`:

```json
{
  "workOrderId": "…",
  "labor":    { "amount": 0, "currency": "EUR" },
  "parts":    { "amount": 0, "currency": "EUR" },
  "subtotal": { "amount": 0, "currency": "EUR" },
  "discount": { "amount": 0, "currency": "EUR" },
  "tax":      { "amount": 0, "currency": "EUR" },
  "total":    { "amount": 0, "currency": "EUR" }
}
```

- The estimate must use **exactly the same pricing rules as our invoices**: the labor rate for the work order's required
  skill, labor billed in started quarter hours, the premium-customer discount on labor, and VAT. For a completed work order
  the estimate must match the invoice that billing drafts for it (same amounts in every field).
- Labor: all labor logged so far. Parts: all part usages that are currently `reserved` or `consumed` (released ones do not
  count), at the parts' current unit prices.
- Unknown work order → `404`. Cancelled work order → `422` (error code `INVALID_STATE`).

## Acceptance criteria
- Estimates are correct for open, scheduled, in-progress and completed work orders, for standard and premium customers.
- For a completed work order, estimate and drafted invoice agree.
- Existing behaviour is unchanged and CI is green.


---

# FW-103: Dispatch board is too slow

**Type:** Performance · **Priority:** High

## Background
Since we onboarded our regional partners we have about 300 technicians and a few thousand booked appointments per
planning horizon. The dispatch board calls `GET /technicians/available?skill=…&start=…&end=…` every time a dispatcher
picks a time slot, and this call now regularly takes close to a second. Dispatchers are complaining loudly.

## What we want
- `GET /technicians/available` must respond in **well under 100 ms** for a data set of about 300 technicians and about
  3,000 booked appointments (measured in-process on a developer laptop).
- Booking an appointment (`POST /appointments`) must not become slower; ideally it gets faster as well, because it does
  a similar conflict check.
- The results must not change: same technicians, same order, same validation and error behaviour.

## Acceptance criteria
- The lookup meets the performance target on the data set described above.
- Results are identical to the current behaviour.
- Existing behaviour is unchanged and CI is green.


---

# FW-104: Tell customers who is coming

**Type:** Feature · **Priority:** Normal

## Background
When a work order is scheduled we send the customer a "work order scheduled" notification. Customers keep calling the
office to ask *who* will come and *when exactly*. We want to answer that in the notification itself.

## What we want
- The "work order scheduled" notification must contain the **name of the assigned technician** and the **appointment
  window** in the message body, with the window formatted as `YYYY-MM-DD HH:mm-HH:mm UTC`
  (for example `2026-03-17 09:00-11:00 UTC`).
- Everything else about the notification stays as it is (recipient, channel, preferences, subject).

Note from the tech lead: it is fine for the notifications module to depend on the scheduling module for this. That
dependency has been discussed and approved.

## Acceptance criteria
- After scheduling a work order, the customer's "scheduled" message contains the technician's name and the correctly
  formatted window.
- Existing behaviour is unchanged and CI is green.


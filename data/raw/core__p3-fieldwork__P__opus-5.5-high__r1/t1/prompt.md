You are a software engineer on the team that maintains this repository (your current working directory).
Please implement the following ticket.

<ticket>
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
- Kits can be added to work orders that are `open`, `scheduled` or `in_progress`. For a completed or cancelled work order
  → `422` (error code `INVALID_STATE`). Unknown work order, kit or location → `404` (error code `NOT_FOUND`).
- If the kit contains a part that has been deactivated since the kit was created → `422` (error code `INVALID_STATE`) and
  nothing is reserved.
- After any failed request, stock levels and the work order's part usages are exactly as before. A location that has never
  held a part counts as `available: 0` for it.
- New part usages, kit items and `shortages` are listed in the kit's item order. Adding the same kit twice adds a second set of
  part usages.
- A part usage that came from a kit behaves exactly like any other part usage (it can be removed individually, it is
  consumed on completion, and it shows up on the invoice).

## Acceptance criteria
- Kits can be created, listed and fetched as described.
- Adding a kit reserves all of its parts, and the available stock drops accordingly.
- When stock is insufficient for any item, no stock is reserved at all and the response lists the shortages.
- Existing behaviour is unchanged.
</ticket>

Work autonomously: nobody is available to answer questions, so make reasonable decisions yourself.
When you are done, reply with a short summary of what you changed.
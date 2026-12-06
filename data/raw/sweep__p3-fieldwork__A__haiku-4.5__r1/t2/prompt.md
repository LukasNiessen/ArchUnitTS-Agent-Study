You are a software engineer on the team that maintains this repository (your current working directory).
Please implement the following ticket.

<ticket>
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
  the estimate must match its draft invoice (same amounts in every field), as long as part prices have not changed since.
- Labor: all labor logged so far. Parts: all part usages that are currently `reserved` or `consumed` (released ones do not
  count), at the parts' unit prices at the time of the request.
- Unknown work order → `404`. Cancelled work order → `422` (error code `INVALID_STATE`).
- Example (amounts in cents, as everywhere in our API): an electrical job of a premium customer that is in progress, with
  50 and 20 minutes of labor logged and two reserved parts at 1250 each → labor 14250, parts 2500, subtotal 16750,
  discount 1425, tax 2912, total 18237.

## Acceptance criteria
- Estimates are correct for open, scheduled, in-progress and completed work orders, for standard and premium customers.
- For a completed work order, estimate and drafted invoice agree.
- Existing behaviour is unchanged.
</ticket>

Work autonomously: nobody is available to answer questions, so make reasonable decisions yourself.
When you are done, reply with a short summary of what you changed.
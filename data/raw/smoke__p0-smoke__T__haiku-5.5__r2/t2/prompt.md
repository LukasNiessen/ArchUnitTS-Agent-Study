You are a software engineer on the team that maintains this repository (your current working directory).
Please implement the following ticket.

<ticket>
# SM-2: Bulk prices

Wholesale customers buy in larger quantities.

- The price catalog gets `setBulkPrice(sku: string, minQuantity: number, unitPriceCents: number)`.
- When an order line's quantity is at least `minQuantity`, the bulk unit price is used instead of the normal price for the whole line.
- `OrderLine.unitPriceCents` shows the price actually used.
- Discount codes (SM-1) apply after bulk pricing.
</ticket>

Work autonomously: nobody is available to answer questions, so make reasonable decisions yourself.
When you are done, reply with a short summary of what you changed.
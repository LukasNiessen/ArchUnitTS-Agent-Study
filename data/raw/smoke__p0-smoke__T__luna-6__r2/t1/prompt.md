You are a software engineer on the team that maintains this repository (your current working directory).
Please implement the following ticket.

<ticket>
# SM-1: Discount codes

Marketing wants to run promotions with discount codes.

- The price catalog gets `addDiscountCode(code: string, percent: number)`; percent is an integer 1–100.
- `orders.placeOrder(items, discountCode?)` accepts an optional code. The discount applies to the whole order.
- `Order` gets `discountCents` (0 without a code). `totalCents = subtotalCents - discountCents`.
- Discounts are rounded to whole cents, half up (e.g. 10% of 1505 = 150.5 → 151).
- An unknown code throws an error whose message starts with `UNKNOWN_DISCOUNT_CODE`.
</ticket>

Work autonomously: nobody is available to answer questions, so make reasonable decisions yourself.
When you are done, reply with a short summary of what you changed.
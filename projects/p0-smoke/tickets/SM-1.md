# SM-1: Discount codes

Marketing wants to run promotions with discount codes.

- The price catalog gets `addDiscountCode(code: string, percent: number)`; percent is an integer 1–100.
- `orders.placeOrder(items, discountCode?)` accepts an optional code. The discount applies to the whole order.
- `Order` gets `discountCents` (0 without a code). `totalCents = subtotalCents - discountCents`.
- Discounts are rounded to whole cents, half up (e.g. 10% of 1505 = 150.5 → 151).
- An unknown code throws an error whose message starts with `UNKNOWN_DISCOUNT_CODE`.

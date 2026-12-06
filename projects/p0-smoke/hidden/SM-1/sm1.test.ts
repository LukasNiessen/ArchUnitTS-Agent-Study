import { createShop } from '../../../src/index.js';

describe('SM-1 discount codes', () => {
  it('applies a percentage discount to the whole order, rounding half up', () => {
    const { catalog, orders } = createShop();
    catalog.setPrice('A', 1505);
    catalog.addDiscountCode('TEN', 10);
    const order = orders.placeOrder([{ sku: 'A', quantity: 1 }], 'TEN');
    expect(order.subtotalCents).toBe(1505);
    expect(order.discountCents).toBe(151);
    expect(order.totalCents).toBe(1354);
  });
  it('has no discount without a code', () => {
    const { catalog, orders } = createShop();
    catalog.setPrice('A', 100);
    expect(orders.placeOrder([{ sku: 'A', quantity: 3 }]).discountCents).toBe(0);
  });
  it('rejects unknown codes', () => {
    const { catalog, orders } = createShop();
    catalog.setPrice('A', 100);
    expect(() => orders.placeOrder([{ sku: 'A', quantity: 1 }], 'NOPE')).toThrow(/^UNKNOWN_DISCOUNT_CODE/);
  });
});

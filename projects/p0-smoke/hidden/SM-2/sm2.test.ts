import { createShop } from '../../../src/index.js';

describe('SM-2 bulk prices', () => {
  it('uses the bulk price from the minimum quantity on', () => {
    const { catalog, orders } = createShop();
    catalog.setPrice('A', 100);
    catalog.setBulkPrice('A', 10, 80);
    const small = orders.placeOrder([{ sku: 'A', quantity: 9 }]);
    const big = orders.placeOrder([{ sku: 'A', quantity: 10 }]);
    expect(small.subtotalCents).toBe(900);
    expect(big.subtotalCents).toBe(800);
    expect(big.lines[0]!.unitPriceCents).toBe(80);
  });
  it('applies discounts after bulk pricing', () => {
    const { catalog, orders } = createShop();
    catalog.setPrice('A', 100);
    catalog.setBulkPrice('A', 10, 80);
    catalog.addDiscountCode('HALF', 50);
    expect(orders.placeOrder([{ sku: 'A', quantity: 10 }], 'HALF').totalCents).toBe(400);
  });
});

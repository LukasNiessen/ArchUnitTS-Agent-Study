import { createShop } from '../src/index.js';

describe('placing orders', () => {
  it('sums the lines', () => {
    const { catalog, orders } = createShop();
    catalog.setPrice('A', 250);
    catalog.setPrice('B', 1000);
    const order = orders.placeOrder([{ sku: 'A', quantity: 2 }, { sku: 'B', quantity: 1 }]);
    expect(order.subtotalCents).toBe(1500);
    expect(order.totalCents).toBe(1500);
  });

  it('rejects unknown skus', () => {
    const { orders } = createShop();
    expect(() => orders.placeOrder([{ sku: 'X', quantity: 1 }])).toThrow('UNKNOWN_SKU');
  });
});

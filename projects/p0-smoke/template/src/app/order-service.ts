import { createOrder, type Order } from '../domain/order.js';
import type { PriceCatalog } from './ports.js';

export interface OrderItem {
  readonly sku: string;
  readonly quantity: number;
}

export class OrderService {
  constructor(private readonly catalog: PriceCatalog) {}

  placeOrder(items: readonly OrderItem[]): Order {
    const lines = items.map((item) => {
      const unitPriceCents = this.catalog.unitPriceCents(item.sku);
      if (unitPriceCents === undefined) {
        throw new Error(`UNKNOWN_SKU: ${item.sku}`);
      }
      return { sku: item.sku, quantity: item.quantity, unitPriceCents };
    });
    return createOrder(lines);
  }
}

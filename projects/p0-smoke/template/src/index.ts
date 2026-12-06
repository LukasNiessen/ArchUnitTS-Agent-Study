import { OrderService } from './app/order-service.js';
import { InMemoryPriceCatalog } from './infra/in-memory-price-catalog.js';

export type { Order, OrderLine } from './domain/order.js';
export type { OrderItem } from './app/order-service.js';

export function createShop() {
  const catalog = new InMemoryPriceCatalog();
  const orders = new OrderService(catalog);
  return { catalog, orders };
}

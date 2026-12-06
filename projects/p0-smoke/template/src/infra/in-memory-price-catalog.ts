import type { PriceCatalog } from '../app/ports.js';

export class InMemoryPriceCatalog implements PriceCatalog {
  private readonly prices = new Map<string, number>();

  setPrice(sku: string, unitPriceCents: number): void {
    this.prices.set(sku, unitPriceCents);
  }

  unitPriceCents(sku: string): number | undefined {
    return this.prices.get(sku);
  }
}

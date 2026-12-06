export interface PriceCatalog {
  unitPriceCents(sku: string): number | undefined;
}

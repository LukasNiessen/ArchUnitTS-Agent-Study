export interface OrderLine {
  readonly sku: string;
  readonly quantity: number;
  readonly unitPriceCents: number;
}

export interface Order {
  readonly lines: readonly OrderLine[];
  readonly subtotalCents: number;
  readonly totalCents: number;
}

export function createOrder(lines: readonly OrderLine[]): Order {
  for (const line of lines) {
    if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
      throw new Error(`INVALID_QUANTITY: ${line.sku}`);
    }
  }
  const subtotalCents = lines.reduce((sum, l) => sum + l.quantity * l.unitPriceCents, 0);
  return { lines, subtotalCents, totalCents: subtotalCents };
}

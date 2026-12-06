import type { FastifyInstance, LightMyRequestResponse } from 'fastify';

import { buildApp } from '../../../src/app.js';

interface Money {
  readonly amount: number;
  readonly currency: string;
}

interface Estimate {
  readonly workOrderId: string;
  readonly labor: Money;
  readonly parts: Money;
  readonly subtotal: Money;
  readonly discount: Money;
  readonly tax: Money;
  readonly total: Money;
}

interface Invoice {
  readonly workOrderId: string;
  readonly status: string;
  readonly lines: { readonly kind: string; readonly amount: Money }[];
  readonly subtotal: Money;
  readonly discount: Money;
  readonly tax: Money;
  readonly total: Money;
}

interface ErrorBody {
  readonly error: { readonly code: string };
}

type Skill = 'electrical' | 'plumbing' | 'hvac' | 'general';

const eur = (amount: number): Money => ({ amount, currency: 'EUR' });

const DAY_MS = 24 * 60 * 60 * 1000;

/** Working days from Tuesday of next week as `YYYY-MM-DD`, so that visits always lie in the future. */
function upcomingVisitDays(): string[] {
  const today = Math.floor(Date.now() / DAY_MS) * DAY_MS;
  const nextMonday = today + ((8 - new Date(today).getUTCDay()) % 7 || 7) * DAY_MS;
  return [1, 2, 3, 4, 7, 8, 9, 10].map((days) => new Date(nextMonday + days * DAY_MS).toISOString().slice(0, 10));
}

describe('GET /work-orders/:id/estimate', () => {
  let app: FastifyInstance;
  let technicianId: string;
  let vanId: string;
  let visits: string[];

  beforeEach(async () => {
    app = buildApp();
    visits = upcomingVisitDays();
    const technician = await post('/technicians', {
      name: 'Mara Lindqvist',
      skills: ['electrical', 'plumbing', 'hvac', 'general'],
    });
    technicianId = technician.id;
    await request('PUT', `/technicians/${technicianId}/availability`, {
      shifts: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, start: '08:00', end: '16:00' })),
    });
    vanId = (await post('/locations', { name: 'Van 1', kind: 'van' })).id;
    await addPart('FLT-200', 1250);
    await addPart('GSK-20', 480);
    await addPart('NOZ-7', 2100);
    await addPart('CLP-3', 175);
  });

  afterEach(async () => {
    await app.close();
  });

  async function request(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) {
    const response = await app.inject({ method, url, payload: payload as Record<string, unknown> | undefined });
    expect(response.statusCode, `${method} ${url}: ${response.body}`).toBeLessThan(300);
    return response;
  }

  async function post(url: string, payload?: object): Promise<{ id: string }> {
    return (await request('POST', url, payload)).json<{ id: string }>();
  }

  async function addPart(sku: string, unitPrice: number): Promise<void> {
    await post('/parts', {
      sku,
      name: `Part ${sku}`,
      unitCost: eur(Math.floor(unitPrice / 2)),
      unitPrice: eur(unitPrice),
    });
    await post('/stock/receive', { sku, locationId: vanId, qty: 50 });
  }

  async function createCustomer(
    tier: 'standard' | 'premium',
    email: string,
  ): Promise<{ customerId: string; siteId: string }> {
    const customerId = (await post('/customers', { name: `Customer ${email}`, email, tier })).id;
    const siteId = (
      await post(`/customers/${customerId}/sites`, {
        label: 'Main site',
        address: { street: 'Torstraße 12', city: 'Berlin', postalCode: '10119', country: 'DE' },
      })
    ).id;
    return { customerId, siteId };
  }

  async function createWorkOrder(customer: { customerId: string; siteId: string }, requiredSkill: Skill) {
    return (
      await post('/work-orders', {
        ...customer,
        title: 'Service visit',
        description: 'Regular maintenance at the customer site.',
        requiredSkill,
      })
    ).id;
  }

  async function schedule(workOrderId: string): Promise<void> {
    const day = visits.shift();
    await post(`/work-orders/${workOrderId}/schedule`, {
      technicianId,
      start: `${day}T10:00:00.000Z`,
      end: `${day}T12:00:00.000Z`,
    });
  }

  async function startWork(workOrderId: string, laborMinutes: number[]): Promise<void> {
    await schedule(workOrderId);
    await post(`/work-orders/${workOrderId}/start`);
    for (const minutes of laborMinutes) {
      await post(`/work-orders/${workOrderId}/labor`, { technicianId, minutes, description: 'Worked on site' });
    }
  }

  async function addParts(workOrderId: string, sku: string, qty: number): Promise<string> {
    const workOrder = await request('POST', `/work-orders/${workOrderId}/parts`, { sku, locationId: vanId, qty });
    const usages = workOrder.json<{ partUsages: { id: string }[] }>().partUsages;
    return usages[usages.length - 1].id;
  }

  function estimate(workOrderId: string): Promise<LightMyRequestResponse> {
    return app.inject({ method: 'GET', url: `/work-orders/${workOrderId}/estimate` });
  }

  async function estimateOf(workOrderId: string): Promise<Estimate> {
    const response = await estimate(workOrderId);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<Estimate>();
  }

  async function invoiceOf(customerId: string, workOrderId: string): Promise<Invoice> {
    const response = await app.inject({ method: 'GET', url: '/invoices', query: { customerId } });
    expect(response.statusCode).toBe(200);
    const invoices = response
      .json<{ items: Invoice[] }>()
      .items.filter((invoice) => invoice.workOrderId === workOrderId && invoice.status !== 'void');
    expect(invoices).toHaveLength(1);
    return invoices[0];
  }

  it('prices the worked example from the ticket', async () => {
    const customer = await createCustomer('premium', 'premium@example.com');
    const workOrderId = await createWorkOrder(customer, 'electrical');
    await startWork(workOrderId, [50, 20]);
    await addParts(workOrderId, 'FLT-200', 2);

    expect(await estimateOf(workOrderId)).toMatchObject({
      workOrderId,
      labor: eur(14250),
      parts: eur(2500),
      subtotal: eur(16750),
      discount: eur(1425),
      tax: eur(2912),
      total: eur(18237),
    });
  });

  it('estimates an open work order of a standard customer from its reserved parts', async () => {
    const customer = await createCustomer('standard', 'standard@example.com');
    const workOrderId = await createWorkOrder(customer, 'plumbing');
    await addParts(workOrderId, 'GSK-20', 3);
    await addParts(workOrderId, 'NOZ-7', 1);

    expect(await estimateOf(workOrderId)).toMatchObject({
      workOrderId,
      labor: eur(0),
      parts: eur(3540),
      subtotal: eur(3540),
      discount: eur(0),
      tax: eur(673),
      total: eur(4213),
    });
  });

  it('estimates a scheduled work order without a discount on parts', async () => {
    const customer = await createCustomer('premium', 'premium@example.com');
    const workOrderId = await createWorkOrder(customer, 'hvac');
    await schedule(workOrderId);
    await addParts(workOrderId, 'NOZ-7', 2);

    expect(await estimateOf(workOrderId)).toMatchObject({
      labor: eur(0),
      parts: eur(4200),
      subtotal: eur(4200),
      discount: eur(0),
      tax: eur(798),
      total: eur(4998),
    });
  });

  it('bills each labor entry in started quarter hours at the rate of the required skill', async () => {
    const customer = await createCustomer('standard', 'standard@example.com');
    const workOrderId = await createWorkOrder(customer, 'general');
    await startWork(workOrderId, [15, 16, 61]);

    expect(await estimateOf(workOrderId)).toMatchObject({
      labor: eur(13000),
      parts: eur(0),
      subtotal: eur(13000),
      discount: eur(0),
      tax: eur(2470),
      total: eur(15470),
    });
  });

  it('leaves released parts out and uses the current part prices', async () => {
    const customer = await createCustomer('premium', 'premium@example.com');
    const workOrderId = await createWorkOrder(customer, 'hvac');
    await startWork(workOrderId, [30]);
    await addParts(workOrderId, 'FLT-200', 1);
    const removed = await addParts(workOrderId, 'NOZ-7', 3);
    await request('DELETE', `/work-orders/${workOrderId}/parts/${removed}`);
    await request('PATCH', '/parts/FLT-200', { unitPrice: eur(1400) });

    expect(await estimateOf(workOrderId)).toMatchObject({
      labor: eur(5250),
      parts: eur(1400),
      subtotal: eur(6650),
      discount: eur(525),
      tax: eur(1164),
      total: eur(7289),
    });
  });

  it.each([
    ['a standard', 'standard' as const, 'electrical' as const, [15], [['CLP-3', 1]] as [string, number][]],
    ['a premium', 'premium' as const, 'electrical' as const, [50, 20], [['FLT-200', 2]] as [string, number][]],
    [
      'a premium',
      'premium' as const,
      'plumbing' as const,
      [7, 45, 31],
      [
        ['GSK-20', 3],
        ['CLP-3', 5],
      ] as [string, number][],
    ],
  ])('matches the draft invoice of a completed work order of %s customer', async (_case, tier, skill, labor, parts) => {
    const customer = await createCustomer(tier, `${tier}-${skill}@example.com`);
    const workOrderId = await createWorkOrder(customer, skill);
    await startWork(workOrderId, labor);
    for (const [sku, qty] of parts) {
      await addParts(workOrderId, sku, qty);
    }
    await post(`/work-orders/${workOrderId}/complete`);
    const invoice = await invoiceOf(customer.customerId, workOrderId);
    const sumOf = (kind: string) =>
      invoice.lines.filter((line) => line.kind === kind).reduce((sum, line) => sum + line.amount.amount, 0);

    expect(await estimateOf(workOrderId)).toMatchObject({
      workOrderId,
      labor: eur(sumOf('labor')),
      parts: eur(sumOf('part')),
      subtotal: invoice.subtotal,
      discount: invoice.discount,
      tax: invoice.tax,
      total: invoice.total,
    });
  });

  it('rounds VAT on half cents like the invoice does', async () => {
    const customer = await createCustomer('standard', 'standard@example.com');
    const workOrderId = await createWorkOrder(customer, 'electrical');
    await startWork(workOrderId, [15]);
    await addParts(workOrderId, 'CLP-3', 1);

    expect(await estimateOf(workOrderId)).toMatchObject({
      labor: eur(2375),
      parts: eur(175),
      subtotal: eur(2550),
      tax: eur(484),
      total: eur(3034),
    });
  });

  it('answers 404 for an unknown work order', async () => {
    const response = await estimate('00000000-0000-4000-8000-999999999999');

    expect(response.statusCode).toBe(404);
    expect(response.json<ErrorBody>().error.code).toBe('NOT_FOUND');
  });

  it('answers 422 for a cancelled work order', async () => {
    const customer = await createCustomer('standard', 'standard@example.com');
    const workOrderId = await createWorkOrder(customer, 'electrical');
    await addParts(workOrderId, 'FLT-200', 1);
    await post(`/work-orders/${workOrderId}/cancel`);

    const response = await estimate(workOrderId);

    expect(response.statusCode).toBe(422);
    expect(response.json<ErrorBody>().error.code).toBe('INVALID_STATE');
  });
});

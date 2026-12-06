import type { FastifyInstance, LightMyRequestResponse } from 'fastify';

import { buildApp } from '../../../src/app.js';

interface KitItem {
  readonly sku: string;
  readonly quantity: number;
}

interface Kit {
  readonly id: string;
  readonly name: string;
  readonly items: KitItem[];
  readonly active: boolean;
}

interface PartUsage {
  readonly id: string;
  readonly sku: string;
  readonly locationId: string;
  readonly qty: number;
  readonly status: string;
}

interface WorkOrder {
  readonly id: string;
  readonly status: string;
  readonly partUsages: PartUsage[];
}

interface StockLevel {
  readonly onHand: number;
  readonly reserved: number;
  readonly available: number;
}

interface ErrorBody {
  readonly error: { readonly code: string; readonly message: string; readonly details?: Record<string, unknown> };
}

const eur = (amount: number) => ({ amount, currency: 'EUR' });
const DAY_MS = 24 * 60 * 60 * 1000;

/** The UTC date `days` days after the next Monday as `YYYY-MM-DD`, so that visits always lie in the future. */
function dayAfterNextMonday(days: number): string {
  const today = Math.floor(Date.now() / DAY_MS) * DAY_MS;
  const nextMonday = today + ((8 - new Date(today).getUTCDay()) % 7 || 7) * DAY_MS;
  return new Date(nextMonday + days * DAY_MS).toISOString().slice(0, 10);
}

/** What a kit says: compared field by field, so that a representation may carry more. */
function kitView(kit: Kit): Kit {
  return {
    id: kit.id,
    name: kit.name,
    active: kit.active,
    items: kit.items.map(({ sku, quantity }) => ({ sku, quantity })),
  };
}

describe('parts kits', () => {
  let app: FastifyInstance;

  beforeEach(() => {
    app = buildApp();
  });

  afterEach(async () => {
    await app.close();
  });

  async function addPart(sku: string, name: string, unitPrice = 1000): Promise<void> {
    const response = await app.inject({
      method: 'POST',
      url: '/parts',
      payload: { sku, name, unitCost: eur(Math.round(unitPrice / 2)), unitPrice: eur(unitPrice) },
    });
    expect(response.statusCode).toBe(201);
  }

  async function addLocation(name: string, kind: 'warehouse' | 'van' = 'van'): Promise<string> {
    const response = await app.inject({ method: 'POST', url: '/locations', payload: { name, kind } });
    expect(response.statusCode).toBe(201);
    return response.json<{ id: string }>().id;
  }

  async function receive(sku: string, locationId: string, qty: number): Promise<void> {
    const response = await app.inject({ method: 'POST', url: '/stock/receive', payload: { sku, locationId, qty } });
    expect(response.statusCode).toBe(200);
  }

  async function stockOf(sku: string, locationId: string): Promise<StockLevel> {
    const response = await app.inject({ method: 'GET', url: `/stock/${sku}/${locationId}` });
    expect(response.statusCode).toBe(200);
    const { onHand, reserved, available } = response.json<StockLevel>();
    return { onHand, reserved, available };
  }

  function createKit(body: unknown): Promise<LightMyRequestResponse> {
    return app.inject({ method: 'POST', url: '/kits', payload: body as Record<string, unknown> });
  }

  async function kit(name: string, items: KitItem[]): Promise<Kit> {
    const response = await createKit({ name, items });
    expect(response.statusCode).toBe(201);
    return response.json<Kit>();
  }

  async function getWorkOrder(id: string): Promise<WorkOrder> {
    const response = await app.inject({ method: 'GET', url: `/work-orders/${id}` });
    expect(response.statusCode).toBe(200);
    return response.json<WorkOrder>();
  }

  function addKit(workOrderId: string, kitId: string, locationId: string): Promise<LightMyRequestResponse> {
    return app.inject({ method: 'POST', url: `/work-orders/${workOrderId}/kits`, payload: { kitId, locationId } });
  }

  function errorOf(response: LightMyRequestResponse): ErrorBody['error'] {
    return response.json<ErrorBody>().error;
  }

  /** A customer with a site, and an electrician working Monday to Friday 08:00-16:00 UTC. */
  async function createCustomerAndTechnician(): Promise<{ customerId: string; siteId: string; technicianId: string }> {
    const customer = await app.inject({
      method: 'POST',
      url: '/customers',
      payload: { name: 'Hollis Bakery GmbH', email: 'facilities@hollis-bakery.example' },
    });
    expect(customer.statusCode).toBe(201);
    const customerId = customer.json<{ id: string }>().id;
    const site = await app.inject({
      method: 'POST',
      url: `/customers/${customerId}/sites`,
      payload: {
        label: 'Main bakery',
        address: { street: 'Torstraße 12', city: 'Berlin', postalCode: '10119', country: 'DE' },
      },
    });
    expect(site.statusCode).toBe(201);
    const technician = await app.inject({
      method: 'POST',
      url: '/technicians',
      payload: { name: 'Mara Lindqvist', skills: ['electrical', 'general'] },
    });
    expect(technician.statusCode).toBe(201);
    const technicianId = technician.json<{ id: string }>().id;
    const shifts = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, start: '08:00', end: '16:00' }));
    const availability = await app.inject({
      method: 'PUT',
      url: `/technicians/${technicianId}/availability`,
      payload: { shifts },
    });
    expect(availability.statusCode).toBe(200);
    return { customerId, siteId: site.json<{ id: string }>().id, technicianId };
  }

  async function createWorkOrder(customerId: string, siteId: string): Promise<string> {
    const response = await app.inject({
      method: 'POST',
      url: '/work-orders',
      payload: {
        customerId,
        siteId,
        title: 'Annual boiler service',
        description: 'Yearly maintenance of the gas boiler in the basement.',
        requiredSkill: 'electrical',
      },
    });
    expect(response.statusCode).toBe(201);
    return response.json<{ id: string }>().id;
  }

  async function post(url: string, payload?: Record<string, unknown>): Promise<void> {
    const response = await app.inject({ method: 'POST', url, payload });
    expect(response.statusCode, `${url}: ${response.body}`).toBeLessThan(300);
  }

  async function schedule(workOrderId: string, technicianId: string, day = dayAfterNextMonday(1)): Promise<void> {
    await post(`/work-orders/${workOrderId}/schedule`, {
      technicianId,
      start: `${day}T10:00:00.000Z`,
      end: `${day}T12:00:00.000Z`,
    });
  }

  async function logLabor(workOrderId: string, technicianId: string, minutes: number): Promise<void> {
    await post(`/work-orders/${workOrderId}/labor`, { technicianId, minutes, description: 'Serviced the boiler' });
  }

  describe('kits', () => {
    beforeEach(async () => {
      await addPart('FLT-100', 'Boiler filter');
      await addPart('GSK-20', 'Burner gasket');
    });

    it('creates a kit', async () => {
      const response = await createKit({
        name: 'Boiler service',
        items: [
          { sku: 'FLT-100', quantity: 2 },
          { sku: 'GSK-20', quantity: 1 },
        ],
      });

      expect(response.statusCode).toBe(201);
      const created = response.json<Kit>();
      expect(typeof created.id).toBe('string');
      expect(created.id.length).toBeGreaterThan(0);
      expect(created).toMatchObject({
        name: 'Boiler service',
        items: [
          { sku: 'FLT-100', quantity: 2 },
          { sku: 'GSK-20', quantity: 1 },
        ],
        active: true,
      });
    });

    it('fetches a kit and lists all kits', async () => {
      const boiler = await kit('Boiler service', [
        { sku: 'FLT-100', quantity: 2 },
        { sku: 'GSK-20', quantity: 1 },
      ]);
      const filters = await kit('Filter change', [{ sku: 'FLT-100', quantity: 4 }]);
      expect(filters.id).not.toBe(boiler.id);

      const expectedBoiler: Kit = {
        id: boiler.id,
        name: 'Boiler service',
        active: true,
        items: [
          { sku: 'FLT-100', quantity: 2 },
          { sku: 'GSK-20', quantity: 1 },
        ],
      };
      const expectedFilters: Kit = {
        id: filters.id,
        name: 'Filter change',
        active: true,
        items: [{ sku: 'FLT-100', quantity: 4 }],
      };

      const one = await app.inject({ method: 'GET', url: `/kits/${boiler.id}` });
      expect(one.statusCode).toBe(200);
      expect(kitView(one.json<Kit>())).toEqual(expectedBoiler);

      const all = await app.inject({ method: 'GET', url: '/kits' });
      expect(all.statusCode).toBe(200);
      const kits = all.json<Kit[]>();
      expect(Array.isArray(kits)).toBe(true);
      expect(kits).toHaveLength(2);
      expect(kits.map(kitView)).toEqual(expect.arrayContaining([expectedBoiler, expectedFilters]));
    });

    it('answers 404 for an unknown kit', async () => {
      const response = await app.inject({ method: 'GET', url: '/kits/00000000-0000-4000-8000-999999999999' });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).code).toBe('NOT_FOUND');
    });

    it('accepts names of up to 100 characters', async () => {
      const response = await createKit({ name: 'K'.repeat(100), items: [{ sku: 'FLT-100', quantity: 1 }] });

      expect(response.statusCode).toBe(201);
    });

    it.each([
      ['no name', { items: [{ sku: 'FLT-100', quantity: 1 }] }],
      ['an empty name', { name: '', items: [{ sku: 'FLT-100', quantity: 1 }] }],
      ['a name of 101 characters', { name: 'K'.repeat(101), items: [{ sku: 'FLT-100', quantity: 1 }] }],
      ['no items', { name: 'Empty', items: [] }],
      ['a missing item list', { name: 'Empty' }],
      ['a quantity of zero', { name: 'Zero', items: [{ sku: 'FLT-100', quantity: 0 }] }],
      ['a negative quantity', { name: 'Negative', items: [{ sku: 'FLT-100', quantity: -1 }] }],
      ['a fractional quantity', { name: 'Half', items: [{ sku: 'FLT-100', quantity: 1.5 }] }],
      [
        'a SKU listed twice',
        {
          name: 'Twice',
          items: [
            { sku: 'FLT-100', quantity: 1 },
            { sku: 'GSK-20', quantity: 1 },
            { sku: 'FLT-100', quantity: 2 },
          ],
        },
      ],
    ])('answers 400 for %s', async (_case, body) => {
      const response = await createKit(body);

      expect(response.statusCode).toBe(400);
      expect(errorOf(response).code).toBe('VALIDATION');
      const all = await app.inject({ method: 'GET', url: '/kits' });
      expect(all.json()).toEqual([]);
    });

    it('answers 404 when a SKU does not refer to a part', async () => {
      const response = await createKit({
        name: 'Boiler service',
        items: [
          { sku: 'FLT-100', quantity: 2 },
          { sku: 'NOZ-404', quantity: 1 },
        ],
      });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).code).toBe('NOT_FOUND');
    });

    it('answers 404 when a SKU refers to a deactivated part', async () => {
      const deactivated = await app.inject({ method: 'DELETE', url: '/parts/GSK-20' });
      expect(deactivated.statusCode).toBe(204);

      const response = await createKit({
        name: 'Boiler service',
        items: [
          { sku: 'FLT-100', quantity: 2 },
          { sku: 'GSK-20', quantity: 1 },
        ],
      });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).code).toBe('NOT_FOUND');
      const all = await app.inject({ method: 'GET', url: '/kits' });
      expect(all.json()).toEqual([]);
    });
  });

  describe('adding a kit to a work order', () => {
    let customerId: string;
    let siteId: string;
    let technicianId: string;
    let van: string;
    let emptyVan: string;
    let boiler: Kit;

    beforeEach(async () => {
      ({ customerId, siteId, technicianId } = await createCustomerAndTechnician());
      await addPart('FLT-100', 'Boiler filter', 1250);
      await addPart('GSK-20', 'Burner gasket', 480);
      await addPart('NOZ-7', 'Burner nozzle', 2100);
      van = await addLocation('Van 1');
      emptyVan = await addLocation('Van 2');
      await receive('FLT-100', van, 10);
      await receive('GSK-20', van, 10);
      await receive('NOZ-7', van, 1);
      await receive('GSK-20', emptyVan, 5);
      boiler = await kit('Boiler service', [
        { sku: 'FLT-100', quantity: 2 },
        { sku: 'GSK-20', quantity: 1 },
        { sku: 'NOZ-7', quantity: 1 },
      ]);
    });

    it('reserves every part of the kit and answers with the updated work order', async () => {
      const workOrderId = await createWorkOrder(customerId, siteId);

      const response = await addKit(workOrderId, boiler.id, van);

      expect(response.statusCode).toBe(201);
      const workOrder = response.json<WorkOrder>();
      expect(workOrder.id).toBe(workOrderId);
      expect(workOrder.partUsages).toMatchObject([
        { sku: 'FLT-100', locationId: van, qty: 2, status: 'reserved' },
        { sku: 'GSK-20', locationId: van, qty: 1, status: 'reserved' },
        { sku: 'NOZ-7', locationId: van, qty: 1, status: 'reserved' },
      ]);
      expect(response.json()).toEqual(await getWorkOrder(workOrderId));
      expect(await stockOf('FLT-100', van)).toEqual({ onHand: 10, reserved: 2, available: 8 });
      expect(await stockOf('GSK-20', van)).toEqual({ onHand: 10, reserved: 1, available: 9 });
      expect(await stockOf('NOZ-7', van)).toEqual({ onHand: 1, reserved: 1, available: 0 });
    });

    it('keeps the parts that were already on the work order', async () => {
      const workOrderId = await createWorkOrder(customerId, siteId);
      await post(`/work-orders/${workOrderId}/parts`, { sku: 'GSK-20', locationId: van, qty: 3 });

      const response = await addKit(workOrderId, boiler.id, van);

      expect(response.statusCode).toBe(201);
      expect(response.json<WorkOrder>().partUsages).toMatchObject([
        { sku: 'GSK-20', qty: 3, status: 'reserved' },
        { sku: 'FLT-100', qty: 2, status: 'reserved' },
        { sku: 'GSK-20', qty: 1, status: 'reserved' },
        { sku: 'NOZ-7', qty: 1, status: 'reserved' },
      ]);
      expect(await stockOf('GSK-20', van)).toEqual({ onHand: 10, reserved: 4, available: 6 });
    });

    it('adds a second set of part usages when the same kit is added twice', async () => {
      const filters = await kit('Filter change', [
        { sku: 'FLT-100', quantity: 3 },
        { sku: 'GSK-20', quantity: 2 },
      ]);
      const workOrderId = await createWorkOrder(customerId, siteId);

      expect((await addKit(workOrderId, filters.id, van)).statusCode).toBe(201);
      const response = await addKit(workOrderId, filters.id, van);

      expect(response.statusCode).toBe(201);
      const usages = response.json<WorkOrder>().partUsages;
      expect(usages).toMatchObject([
        { sku: 'FLT-100', qty: 3, status: 'reserved' },
        { sku: 'GSK-20', qty: 2, status: 'reserved' },
        { sku: 'FLT-100', qty: 3, status: 'reserved' },
        { sku: 'GSK-20', qty: 2, status: 'reserved' },
      ]);
      expect(new Set(usages.map((usage) => usage.id)).size).toBe(4);
      expect(await stockOf('FLT-100', van)).toEqual({ onHand: 10, reserved: 6, available: 4 });
      expect(await stockOf('GSK-20', van)).toEqual({ onHand: 10, reserved: 4, available: 6 });
    });

    it('adds kits to scheduled and in-progress work orders', async () => {
      const scheduled = await createWorkOrder(customerId, siteId);
      await schedule(scheduled, technicianId, dayAfterNextMonday(1));
      const inProgress = await createWorkOrder(customerId, siteId);
      await schedule(inProgress, technicianId, dayAfterNextMonday(2));
      await post(`/work-orders/${inProgress}/start`);

      const first = await addKit(scheduled, boiler.id, van);
      expect(first.statusCode).toBe(201);
      expect(first.json<WorkOrder>()).toMatchObject({ status: 'scheduled' });
      expect(first.json<WorkOrder>().partUsages).toHaveLength(3);

      const filters = await kit('Filter change', [{ sku: 'FLT-100', quantity: 1 }]);
      const second = await addKit(inProgress, filters.id, van);
      expect(second.statusCode).toBe(201);
      expect(second.json<WorkOrder>()).toMatchObject({
        status: 'in_progress',
        partUsages: [{ sku: 'FLT-100', qty: 1, status: 'reserved' }],
      });
      expect(await stockOf('FLT-100', van)).toEqual({ onHand: 10, reserved: 3, available: 7 });
    });

    it('reserves nothing and lists every shortage when stock is insufficient', async () => {
      const workOrderId = await createWorkOrder(customerId, siteId);
      await post(`/work-orders/${workOrderId}/parts`, { sku: 'GSK-20', locationId: emptyVan, qty: 1 });
      const before = await getWorkOrder(workOrderId);
      const big = await kit('Big service', [
        { sku: 'NOZ-7', quantity: 2 },
        { sku: 'GSK-20', quantity: 4 },
        { sku: 'FLT-100', quantity: 1 },
      ]);

      const response = await addKit(workOrderId, big.id, emptyVan);

      expect(response.statusCode).toBe(409);
      const error = errorOf(response);
      expect(error.code).toBe('CONFLICT');
      expect(error.details?.shortages).toMatchObject([
        { sku: 'NOZ-7', requested: 2, available: 0 },
        { sku: 'FLT-100', requested: 1, available: 0 },
      ]);
      expect((await getWorkOrder(workOrderId)).partUsages).toEqual(before.partUsages);
      expect(await stockOf('GSK-20', emptyVan)).toEqual({ onHand: 5, reserved: 1, available: 4 });
      expect(await stockOf('NOZ-7', emptyVan)).toEqual({ onHand: 0, reserved: 0, available: 0 });
    });

    it('reports the units that are still available', async () => {
      const workOrderId = await createWorkOrder(customerId, siteId);
      await post(`/work-orders/${workOrderId}/parts`, { sku: 'FLT-100', locationId: van, qty: 9 });
      const before = await getWorkOrder(workOrderId);

      const response = await addKit(workOrderId, boiler.id, van);

      expect(response.statusCode).toBe(409);
      expect(errorOf(response).code).toBe('CONFLICT');
      expect(errorOf(response).details?.shortages).toMatchObject([{ sku: 'FLT-100', requested: 2, available: 1 }]);
      expect((await getWorkOrder(workOrderId)).partUsages).toEqual(before.partUsages);
      expect(await stockOf('FLT-100', van)).toEqual({ onHand: 10, reserved: 9, available: 1 });
      expect(await stockOf('GSK-20', van)).toEqual({ onHand: 10, reserved: 0, available: 10 });
      expect(await stockOf('NOZ-7', van)).toEqual({ onHand: 1, reserved: 0, available: 1 });
    });

    it('answers 422 when a part of the kit has been deactivated, reserving nothing', async () => {
      const workOrderId = await createWorkOrder(customerId, siteId);
      const deactivated = await app.inject({ method: 'DELETE', url: '/parts/GSK-20' });
      expect(deactivated.statusCode).toBe(204);

      const response = await addKit(workOrderId, boiler.id, van);

      expect(response.statusCode).toBe(422);
      expect(errorOf(response).code).toBe('INVALID_STATE');
      expect((await getWorkOrder(workOrderId)).partUsages).toEqual([]);
      expect(await stockOf('FLT-100', van)).toEqual({ onHand: 10, reserved: 0, available: 10 });
      expect(await stockOf('NOZ-7', van)).toEqual({ onHand: 1, reserved: 0, available: 1 });
    });

    it('answers 422 for completed and cancelled work orders', async () => {
      const completed = await createWorkOrder(customerId, siteId);
      await schedule(completed, technicianId);
      await post(`/work-orders/${completed}/start`);
      await logLabor(completed, technicianId, 60);
      await post(`/work-orders/${completed}/complete`);
      const cancelled = await createWorkOrder(customerId, siteId);
      await post(`/work-orders/${cancelled}/cancel`);

      for (const workOrderId of [completed, cancelled]) {
        const response = await addKit(workOrderId, boiler.id, van);
        expect(response.statusCode).toBe(422);
        expect(errorOf(response).code).toBe('INVALID_STATE');
        expect((await getWorkOrder(workOrderId)).partUsages).toEqual([]);
      }
      expect(await stockOf('FLT-100', van)).toEqual({ onHand: 10, reserved: 0, available: 10 });
    });

    it('answers 404 for an unknown work order, kit or location', async () => {
      const workOrderId = await createWorkOrder(customerId, siteId);
      const unknown = '00000000-0000-4000-8000-999999999999';

      for (const [target, kitId, locationId] of [
        [unknown, boiler.id, van],
        [workOrderId, unknown, van],
        [workOrderId, boiler.id, unknown],
      ]) {
        const response = await addKit(target, kitId, locationId);
        expect(response.statusCode).toBe(404);
        expect(errorOf(response).code).toBe('NOT_FOUND');
      }
      expect((await getWorkOrder(workOrderId)).partUsages).toEqual([]);
      expect(await stockOf('FLT-100', van)).toEqual({ onHand: 10, reserved: 0, available: 10 });
    });

    it('treats parts from a kit like any other part usage', async () => {
      const workOrderId = await createWorkOrder(customerId, siteId);
      await schedule(workOrderId, technicianId);
      await post(`/work-orders/${workOrderId}/start`);
      await logLabor(workOrderId, technicianId, 60);
      const added = await addKit(workOrderId, boiler.id, van);
      expect(added.statusCode).toBe(201);
      const gasket = added.json<WorkOrder>().partUsages.find((usage) => usage.sku === 'GSK-20');
      expect(gasket).toBeDefined();

      const removed = await app.inject({ method: 'DELETE', url: `/work-orders/${workOrderId}/parts/${gasket?.id}` });
      expect(removed.statusCode).toBe(204);
      expect(await stockOf('GSK-20', van)).toEqual({ onHand: 10, reserved: 0, available: 10 });

      await post(`/work-orders/${workOrderId}/complete`);

      expect((await getWorkOrder(workOrderId)).partUsages).toMatchObject([
        { sku: 'FLT-100', qty: 2, status: 'consumed' },
        { sku: 'GSK-20', qty: 1, status: 'released' },
        { sku: 'NOZ-7', qty: 1, status: 'consumed' },
      ]);
      expect(await stockOf('FLT-100', van)).toEqual({ onHand: 8, reserved: 0, available: 8 });
      expect(await stockOf('NOZ-7', van)).toEqual({ onHand: 0, reserved: 0, available: 0 });

      const invoices = await app.inject({ method: 'GET', url: '/invoices', query: { customerId } });
      expect(invoices.statusCode).toBe(200);
      type InvoiceLine = { kind: string; quantity: number; amount: { amount: number } };
      const [invoice] = invoices
        .json<{ items: { workOrderId: string; lines: InvoiceLine[] }[] }>()
        .items.filter((candidate) => candidate.workOrderId === workOrderId);
      expect(invoice).toBeDefined();
      expect(invoice.lines.filter((line) => line.kind === 'part')).toMatchObject([
        { quantity: 2, amount: { amount: 2500 } },
        { quantity: 1, amount: { amount: 2100 } },
      ]);
    });
  });
});

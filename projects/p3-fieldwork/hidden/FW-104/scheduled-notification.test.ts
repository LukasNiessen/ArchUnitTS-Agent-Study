import type { FastifyInstance } from 'fastify';

import { buildApp } from '../../../src/app.js';

interface Message {
  readonly channel: string;
  readonly recipient: string;
  readonly subject: string;
  readonly body: string;
  readonly relatedEntity: { readonly type: string; readonly id: string };
  readonly status: string;
}

interface WorkOrder {
  readonly id: string;
  readonly number: string;
}

interface Customer {
  readonly id: string;
  readonly siteId: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The UTC date `days` days after the next Monday as `YYYY-MM-DD`, so that visits always lie in the future. */
function dayAfterNextMonday(days: number): string {
  const today = Math.floor(Date.now() / DAY_MS) * DAY_MS;
  const nextMonday = today + ((8 - new Date(today).getUTCDay()) % 7 || 7) * DAY_MS;
  return new Date(nextMonday + days * DAY_MS).toISOString().slice(0, 10);
}

describe('work order scheduled notification', () => {
  let app: FastifyInstance;

  beforeEach(() => {
    app = buildApp();
  });

  afterEach(async () => {
    await app.close();
  });

  async function request(method: 'POST' | 'PUT', url: string, payload: object): Promise<{ id: string }> {
    const response = await app.inject({ method, url, payload: payload as Record<string, unknown> });
    expect(response.statusCode, `${method} ${url}: ${response.body}`).toBeLessThan(300);
    return response.json<{ id: string }>();
  }

  async function createCustomer(email: string, phone?: string): Promise<Customer> {
    const { id } = await request('POST', '/customers', { name: 'Hollis Bakery', email, phone });
    const site = await request('POST', `/customers/${id}/sites`, {
      label: 'Bakery',
      address: { street: 'Torstraße 12', city: 'Berlin', postalCode: '10119', country: 'DE' },
    });
    return { id, siteId: site.id };
  }

  async function createTechnician(name: string): Promise<string> {
    const { id } = await request('POST', '/technicians', { name, skills: ['electrical', 'plumbing'] });
    await request('PUT', `/technicians/${id}/availability`, {
      shifts: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, start: '07:00', end: '18:00' })),
    });
    return id;
  }

  async function scheduleWorkOrder(
    customer: Customer,
    technicianId: string,
    start: string,
    end: string,
  ): Promise<WorkOrder> {
    const response = await app.inject({
      method: 'POST',
      url: '/work-orders',
      payload: {
        customerId: customer.id,
        siteId: customer.siteId,
        title: 'Oven does not heat',
        description: 'The left deck oven stays cold.',
        requiredSkill: 'electrical',
      },
    });
    expect(response.statusCode, response.body).toBe(201);
    const workOrder = response.json<WorkOrder>();
    await request('POST', `/work-orders/${workOrder.id}/schedule`, { technicianId, start, end });
    return workOrder;
  }

  async function messagesAbout(workOrder: WorkOrder): Promise<Message[]> {
    const response = await app.inject({
      method: 'GET',
      url: '/notifications/messages',
      query: { relatedEntityId: workOrder.id },
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<{ items: Message[] }>().items;
  }

  it('tells the customer the name of the technician and the appointment window', async () => {
    const customer = await createCustomer('facilities@hollis-bakery.example');
    const technicianId = await createTechnician('Mara Lindqvist');
    const day = dayAfterNextMonday(1);

    const workOrder = await scheduleWorkOrder(customer, technicianId, `${day}T09:00:00.000Z`, `${day}T11:00:00.000Z`);

    const messages = await messagesAbout(workOrder);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      channel: 'email',
      recipient: 'facilities@hollis-bakery.example',
      subject: `Your appointment for ${workOrder.number} is scheduled`,
      relatedEntity: { type: 'work-order', id: workOrder.id },
      status: 'sent',
    });
    expect(messages[0].body).toContain('Mara Lindqvist');
    expect(messages[0].body).toContain(`${day} 09:00-11:00 UTC`);
  });

  it('names the technician the work order was scheduled with', async () => {
    const customer = await createCustomer('facilities@hollis-bakery.example');
    await createTechnician('Mara Lindqvist');
    const technicianId = await createTechnician('Jonas Brehm');
    const day = dayAfterNextMonday(2);

    const workOrder = await scheduleWorkOrder(customer, technicianId, `${day}T07:30:00.000Z`, `${day}T08:15:00.000Z`);

    const [message] = await messagesAbout(workOrder);
    expect(message.body).toContain('Jonas Brehm');
    expect(message.body).toContain(`${day} 07:30-08:15 UTC`);
  });

  it('gives the window in UTC when the appointment was booked with another offset', async () => {
    const customer = await createCustomer('facilities@hollis-bakery.example');
    const technicianId = await createTechnician('Mara Lindqvist');
    const day = dayAfterNextMonday(3);

    const workOrder = await scheduleWorkOrder(customer, technicianId, `${day}T14:30:00+01:00`, `${day}T16:45:00+01:00`);

    const [message] = await messagesAbout(workOrder);
    expect(message.body).toContain('Mara Lindqvist');
    expect(message.body).toContain(`${day} 13:30-15:45 UTC`);
  });

  it('sends the details by text message to a customer who only accepts text messages', async () => {
    const customer = await createCustomer('facilities@hollis-bakery.example', '+49 30 1234567');
    await request('PUT', `/customers/${customer.id}/notification-preferences`, { email: false, sms: true });
    const technicianId = await createTechnician('Mara Lindqvist');
    const day = dayAfterNextMonday(4);

    const workOrder = await scheduleWorkOrder(customer, technicianId, `${day}T15:00:00.000Z`, `${day}T17:00:00.000Z`);

    const messages = await messagesAbout(workOrder);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      channel: 'sms',
      recipient: '+49 30 1234567',
      subject: `Your appointment for ${workOrder.number} is scheduled`,
      status: 'sent',
    });
    expect(messages[0].body).toContain('Mara Lindqvist');
    expect(messages[0].body).toContain(`${day} 15:00-17:00 UTC`);
  });

  it('sends nothing to a customer who accepts no channel', async () => {
    const customer = await createCustomer('facilities@hollis-bakery.example', '+49 30 1234567');
    await request('PUT', `/customers/${customer.id}/notification-preferences`, { email: false, sms: false });
    const technicianId = await createTechnician('Mara Lindqvist');
    const day = dayAfterNextMonday(1);

    const workOrder = await scheduleWorkOrder(customer, technicianId, `${day}T09:00:00.000Z`, `${day}T11:00:00.000Z`);

    expect(await messagesAbout(workOrder)).toEqual([]);
  });
});

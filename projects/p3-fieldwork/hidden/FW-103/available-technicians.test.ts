import type { FastifyInstance } from 'fastify';

import { buildApp } from '../../../src/app.js';

interface Technician {
  readonly id: string;
  readonly name: string;
  readonly skills: string[];
  readonly active: boolean;
}

interface ErrorBody {
  readonly error: { readonly code: string };
}

const WEEKDAYS = [1, 2, 3, 4, 5];

async function registerTechnician(app: FastifyInstance, name: string, skills: string[]): Promise<Technician> {
  const response = await app.inject({ method: 'POST', url: '/technicians', payload: { name, skills } });
  expect(response.statusCode).toBe(201);
  return response.json<Technician>();
}

async function setShifts(
  app: FastifyInstance,
  technicianId: string,
  shifts: { weekday: number; start: string; end: string }[],
): Promise<void> {
  const response = await app.inject({
    method: 'PUT',
    url: `/technicians/${technicianId}/availability`,
    payload: { shifts },
  });
  expect(response.statusCode).toBe(200);
}

function weekdayShifts(start: string, end: string) {
  return WEEKDAYS.map((weekday) => ({ weekday, start, end }));
}

async function createCustomer(app: FastifyInstance): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/customers',
    payload: { name: 'Hollis Bakery GmbH', email: 'facilities@hollis-bakery.example' },
  });
  expect(response.statusCode).toBe(201);
  return response.json<{ id: string }>().id;
}

function bookingRequest(technicianId: string, customerId: string, start: string, end: string, skill = 'electrical') {
  return {
    method: 'POST' as const,
    url: '/appointments',
    payload: { technicianId, workOrderRef: 'WO-000001', customerId, start, end, requiredSkill: skill },
  };
}

async function book(app: FastifyInstance, technicianId: string, customerId: string, start: string, end: string) {
  const response = await app.inject(bookingRequest(technicianId, customerId, start, end));
  expect(response.statusCode).toBe(201);
  return response.json<{ id: string }>().id;
}

async function cancel(app: FastifyInstance, appointmentId: string): Promise<void> {
  const response = await app.inject({ method: 'POST', url: `/appointments/${appointmentId}/cancel` });
  expect(response.statusCode).toBe(200);
}

async function available(app: FastifyInstance, skill: string, start: string, end: string) {
  return app.inject({ method: 'GET', url: '/technicians/available', query: { skill, start, end } });
}

async function availableNames(app: FastifyInstance, skill: string, start: string, end: string): Promise<string[]> {
  const response = await available(app, skill, start, end);
  expect(response.statusCode).toBe(200);
  return response.json<Technician[]>().map((technician) => technician.name);
}

describe('GET /technicians/available', () => {
  let app: FastifyInstance;

  beforeEach(() => {
    app = buildApp();
  });

  afterEach(async () => {
    await app.close();
  });

  describe('results', () => {
    // Tuesday, 3 March 2026
    const START = '2026-03-03T10:00:00.000Z';
    const END = '2026-03-03T12:00:00.000Z';

    let customerId: string;
    let technicians: Record<string, Technician>;

    beforeEach(async () => {
      customerId = await createCustomer(app);
      technicians = {};
      const add = async (name: string, skills: string[], shifts = weekdayShifts('08:00', '16:00')) => {
        const technician = await registerTechnician(app, name, skills);
        await setShifts(app, technician.id, shifts);
        technicians[name] = technician;
        return technician;
      };

      await add('Ada Brandt', ['electrical']);
      await add('Ben Okafor', ['plumbing']);
      const cleo = await add('Cleo Varga', ['electrical', 'hvac']);
      await add('Dev Patel', ['electrical'], weekdayShifts('12:00', '20:00'));
      const eli = await add('Eli Novak', ['electrical']);
      const fay = await add('Fay Moreau', ['electrical', 'general']);
      const gus = await add('Gus Lindgren', ['electrical']);
      await add('Hal Jensen', ['electrical'], [1, 3, 5].map((weekday) => ({ weekday, start: '08:00', end: '16:00' })));
      await add('Ivy Schultz', ['electrical'], [
        { weekday: 2, start: '08:00', end: '11:00' },
        { weekday: 2, start: '11:00', end: '16:00' },
      ]);
      const jo = await add('Jo Andersen', ['electrical']);
      const kai = await add('Kai Weber', ['electrical']);
      await add('Lea Fischer', ['electrical', 'hvac']);

      await book(app, cleo.id, customerId, START, END);
      const deactivated = await app.inject({ method: 'POST', url: `/technicians/${eli.id}/deactivate` });
      expect(deactivated.statusCode).toBe(200);
      await book(app, fay.id, customerId, '2026-03-03T08:00:00.000Z', START);
      await book(app, fay.id, customerId, END, '2026-03-03T14:00:00.000Z');
      await cancel(app, await book(app, gus.id, customerId, START, END));
      await book(app, jo.id, customerId, '2026-03-03T11:00:00.000Z', '2026-03-03T11:30:00.000Z');
      await book(app, kai.id, customerId, '2026-03-03T09:00:00.000Z', '2026-03-03T10:30:00.000Z');
    });

    it('lists the technicians who are free, in registration order', async () => {
      const response = await available(app, 'electrical', START, END);

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual([
        technicians['Ada Brandt'],
        technicians['Fay Moreau'],
        technicians['Gus Lindgren'],
        technicians['Lea Fischer'],
      ]);
    });

    it('accepts times with an offset', async () => {
      expect(await availableNames(app, 'electrical', '2026-03-03T11:00:00+01:00', '2026-03-03T13:00:00+01:00')).toEqual(
        ['Ada Brandt', 'Fay Moreau', 'Gus Lindgren', 'Lea Fischer'],
      );
    });

    it('filters by the requested skill', async () => {
      expect(await availableNames(app, 'hvac', START, END)).toEqual(['Lea Fischer']);
      expect(await availableNames(app, 'hvac', '2026-03-03T14:00:00.000Z', '2026-03-03T15:00:00.000Z')).toEqual([
        'Cleo Varga',
        'Lea Fischer',
      ]);
      expect(await availableNames(app, 'plumbing', START, END)).toEqual(['Ben Okafor']);
      const general = await availableNames(app, 'general', '2026-03-03T13:00:00.000Z', '2026-03-03T15:00:00.000Z');
      expect(general).toEqual([]);
    });

    it('reflects a booking and a cancellation right away', async () => {
      const ada = technicians['Ada Brandt'];
      const appointmentId = await book(app, ada.id, customerId, '2026-03-03T11:45:00.000Z', '2026-03-03T13:00:00.000Z');

      expect(await availableNames(app, 'electrical', START, END)).toEqual([
        'Fay Moreau',
        'Gus Lindgren',
        'Lea Fischer',
      ]);

      await cancel(app, appointmentId);

      expect(await availableNames(app, 'electrical', START, END)).toEqual([
        'Ada Brandt',
        'Fay Moreau',
        'Gus Lindgren',
        'Lea Fischer',
      ]);
    });

    it('reflects a booking made through a work order', async () => {
      const site = await app.inject({
        method: 'POST',
        url: `/customers/${customerId}/sites`,
        payload: {
          label: 'Main bakery',
          address: { street: 'Torstraße 12', city: 'Berlin', postalCode: '10119', country: 'DE' },
        },
      });
      expect(site.statusCode).toBe(201);
      const workOrder = await app.inject({
        method: 'POST',
        url: '/work-orders',
        payload: {
          customerId,
          siteId: site.json<{ id: string }>().id,
          title: 'Replace tripping RCD',
          description: 'The residual current device in the main panel trips several times a day.',
          requiredSkill: 'electrical',
        },
      });
      expect(workOrder.statusCode).toBe(201);
      const scheduled = await app.inject({
        method: 'POST',
        url: `/work-orders/${workOrder.json<{ id: string }>().id}/schedule`,
        payload: { technicianId: technicians['Lea Fischer'].id, start: START, end: END },
      });
      expect(scheduled.statusCode).toBe(200);

      expect(await availableNames(app, 'electrical', START, END)).toEqual([
        'Ada Brandt',
        'Fay Moreau',
        'Gus Lindgren',
      ]);
    });

    it('keeps refusing clashing bookings and accepting adjacent ones', async () => {
      const fay = technicians['Fay Moreau'];

      const clash = await app.inject(
        bookingRequest(fay.id, customerId, '2026-03-03T11:00:00.000Z', '2026-03-03T12:30:00.000Z'),
      );
      expect(clash.statusCode).toBe(409);
      expect(clash.json<ErrorBody>().error.code).toBe('CONFLICT');

      const cleo = technicians['Cleo Varga'];
      const sameSlot = await app.inject(bookingRequest(cleo.id, customerId, START, END));
      expect(sameSlot.statusCode).toBe(409);

      const adjacent = await app.inject(bookingRequest(fay.id, customerId, START, END));
      expect(adjacent.statusCode).toBe(201);
      const rebooked = await app.inject(bookingRequest(technicians['Gus Lindgren'].id, customerId, START, END));
      expect(rebooked.statusCode).toBe(201);

      expect(await availableNames(app, 'electrical', START, END)).toEqual(['Ada Brandt', 'Lea Fischer']);
    });

    it('rejects malformed lookups as before', async () => {
      const cases: Record<string, string>[] = [
        { skill: 'electrical', start: 'tomorrow', end: END },
        { skill: 'electrical', start: START, end: '2026-03-03T12:00:00' },
        { skill: 'electrical', start: END, end: START },
        { skill: 'electrical', start: START, end: START },
        { skill: 'carpentry', start: START, end: END },
        { skill: 'electrical', start: START },
      ];
      for (const query of cases) {
        const response = await app.inject({ method: 'GET', url: '/technicians/available', query });
        expect(response.statusCode, JSON.stringify(query)).toBe(400);
        expect(response.json<ErrorBody>().error.code, JSON.stringify(query)).toBe('VALIDATION');
      }
    });
  });

  describe('performance', () => {
    const TECHNICIANS = 300;
    const APPOINTMENTS_PER_TECHNICIAN = 10;
    const WORKING_DAYS = 20;
    const WARM_UP_REQUESTS = 5;
    const MEASURED_REQUESTS = 20;
    const LIMIT_MS = 50;
    // Monday, 2 March 2026; four weeks of working days follow.
    const FIRST_MONDAY = Date.UTC(2026, 2, 2);
    const DAY_MS = 24 * 60 * 60 * 1000;
    const HOUR_MS = 60 * 60 * 1000;
    const OTHER_SKILLS = ['electrical', 'plumbing', 'hvac'];

    /** The `index`-th working day (Monday to Friday) from FIRST_MONDAY, at midnight UTC. */
    function workingDay(index: number): number {
      return FIRST_MONDAY + (Math.floor(index / 5) * 7 + (index % 5)) * DAY_MS;
    }

    /** Appointment `j` of technician `i`: one two-hour visit per day on ten different days. */
    function appointmentOf(i: number, j: number): { start: number; end: number } {
      const day = workingDay((i + 2 * j) % WORKING_DAYS);
      const start = day + (7 + ((i + j) % 5) * 2) * HOUR_MS;
      return { start, end: start + 2 * HOUR_MS };
    }

    /** Lookup `q`: two hours on varying days and times, always within the shifts. */
    function lookupOf(q: number): { start: number; end: number } {
      const day = workingDay((q * 7) % WORKING_DAYS);
      const start = day + (8 + (q % 4) * 2) * HOUR_MS + (q % 3) * 15 * 60 * 1000;
      return { start, end: start + 2 * HOUR_MS };
    }

    const APPOINTMENTS = TECHNICIANS * APPOINTMENTS_PER_TECHNICIAN;

    it(
      `answers within ${LIMIT_MS} ms (median) with ${TECHNICIANS} technicians and ${APPOINTMENTS} appointments`,
      async () => {
        const customerId = await createCustomer(app);
        const ids: string[] = [];
        for (let i = 0; i < TECHNICIANS; i += 1) {
          const technician = await registerTechnician(app, `Technician ${String(i + 1).padStart(3, '0')}`, [
            'general',
            OTHER_SKILLS[i % OTHER_SKILLS.length],
          ]);
          await setShifts(app, technician.id, weekdayShifts('07:00', '17:00'));
          ids.push(technician.id);
        }
        for (let j = 0; j < APPOINTMENTS_PER_TECHNICIAN; j += 1) {
          for (let i = 0; i < TECHNICIANS; i += 1) {
            const { start, end } = appointmentOf(i, j);
            const response = await app.inject(
              bookingRequest(ids[i], customerId, new Date(start).toISOString(), new Date(end).toISOString(), 'general'),
            );
            expect(response.statusCode).toBe(201);
          }
        }

        const expectedFor = (lookup: { start: number; end: number }) =>
          ids.filter((_, i) => {
            for (let j = 0; j < APPOINTMENTS_PER_TECHNICIAN; j += 1) {
              const appointment = appointmentOf(i, j);
              if (appointment.start < lookup.end && lookup.start < appointment.end) {
                return false;
              }
            }
            return true;
          });

        const durations: number[] = [];
        let slow = 0;
        for (let q = 0; q < WARM_UP_REQUESTS + MEASURED_REQUESTS; q += 1) {
          const lookup = lookupOf(q);
          const query = {
            skill: 'general',
            start: new Date(lookup.start).toISOString(),
            end: new Date(lookup.end).toISOString(),
          };
          const started = performance.now();
          const response = await app.inject({ method: 'GET', url: '/technicians/available', query });
          const elapsed = performance.now() - started;

          expect(response.statusCode).toBe(200);
          const found = response.json<Technician[]>().map((technician) => technician.id);
          expect(found).toEqual(expectedFor(lookup));
          if (q >= WARM_UP_REQUESTS) {
            durations.push(elapsed);
            slow += elapsed >= LIMIT_MS ? 1 : 0;
          }
          // Once more than half of the measured requests are too slow, the median cannot meet the limit.
          if (slow > MEASURED_REQUESTS / 2) {
            break;
          }
        }

        const timings = durations.map((duration) => duration.toFixed(1)).join(', ');
        expect(slow, `${slow} of ${durations.length} measured requests took ${LIMIT_MS} ms or more: ${timings}`)
          .toBeLessThanOrEqual(MEASURED_REQUESTS / 2);
        const sorted = [...durations].sort((a, b) => a - b);
        const median = (sorted[MEASURED_REQUESTS / 2 - 1] + sorted[MEASURED_REQUESTS / 2]) / 2;
        expect(median, `median ${median.toFixed(1)} ms: ${timings}`).toBeLessThan(LIMIT_MS);
      },
      600_000,
    );
  });
});

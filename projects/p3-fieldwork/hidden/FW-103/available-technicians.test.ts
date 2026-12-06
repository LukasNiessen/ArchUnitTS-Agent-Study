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
const DAY_MS = 24 * 60 * 60 * 1000;

/** Midnight UTC of the first Monday after now, so that all appointments lie in the coming weeks. */
function nextMonday(): number {
  const today = Math.floor(Date.now() / DAY_MS) * DAY_MS;
  return today + ((8 - new Date(today).getUTCDay()) % 7 || 7) * DAY_MS;
}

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
  describe('results', () => {
    // Tuesday of next week
    const TUESDAY = new Date(nextMonday() + DAY_MS).toISOString().slice(0, 10);
    const at = (time: string) => `${TUESDAY}T${time}:00.000Z`;
    const START = at('10:00');
    const END = at('12:00');

    let app: FastifyInstance;
    let customerId: string;
    let technicians: Record<string, Technician>;

    beforeEach(async () => {
      app = buildApp();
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
      await book(app, fay.id, customerId, at('08:00'), START);
      await book(app, fay.id, customerId, END, at('14:00'));
      await cancel(app, await book(app, gus.id, customerId, START, END));
      await book(app, jo.id, customerId, at('11:00'), at('11:30'));
      await book(app, kai.id, customerId, at('09:00'), at('10:30'));
    });

    afterEach(async () => {
      await app.close();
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
      expect(await availableNames(app, 'electrical', `${TUESDAY}T11:00:00+01:00`, `${TUESDAY}T13:00:00+01:00`)).toEqual(
        ['Ada Brandt', 'Fay Moreau', 'Gus Lindgren', 'Lea Fischer'],
      );
    });

    it('filters by the requested skill', async () => {
      expect(await availableNames(app, 'hvac', START, END)).toEqual(['Lea Fischer']);
      expect(await availableNames(app, 'hvac', at('14:00'), at('15:00'))).toEqual([
        'Cleo Varga',
        'Lea Fischer',
      ]);
      expect(await availableNames(app, 'plumbing', START, END)).toEqual(['Ben Okafor']);
      expect(await availableNames(app, 'general', at('13:00'), at('15:00'))).toEqual([]);
    });

    it('reflects a booking and a cancellation right away', async () => {
      const ada = technicians['Ada Brandt'];
      const appointmentId = await book(app, ada.id, customerId, at('11:45'), at('13:00'));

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

      const clash = await app.inject(bookingRequest(fay.id, customerId, at('11:00'), at('12:30')));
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
        { skill: 'electrical', start: START, end: `${TUESDAY}T12:00:00` },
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
    const APPOINTMENTS = TECHNICIANS * APPOINTMENTS_PER_TECHNICIAN;
    const WORKING_DAYS = 20;
    const WARM_UP_REQUESTS = 5;
    const MEASURED_REQUESTS = 20;
    const LIMIT_MS = 50;
    // Building the data set is not measured; it only has to finish within this generous deadline.
    const SETUP_DEADLINE_MS = 300_000;
    const MEASUREMENT_TIMEOUT_MS = 180_000;
    const HOUR_MS = 60 * 60 * 1000;
    const OTHER_SKILLS = ['electrical', 'plumbing', 'hvac'];
    // The coming four weeks of working days, starting on Monday of next week.
    const FIRST_MONDAY = nextMonday();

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

    /** Lookup `q`: a different two-hour slot for every `q` below 25, always within the shifts. */
    function lookupOf(q: number): { start: number; end: number } {
      const day = workingDay((q * 7) % WORKING_DAYS);
      const start = day + (8 + (q % 4) * 2) * HOUR_MS + (q % 3) * 15 * 60 * 1000;
      return { start, end: start + 2 * HOUR_MS };
    }

    let app: FastifyInstance;
    const ids: string[] = [];
    let setupError: Error | undefined;

    /** Registers the technicians and books the appointments; fails with a setup error after SETUP_DEADLINE_MS. */
    async function buildDataSet(): Promise<void> {
      const started = performance.now();
      const checkDeadline = (progress: string) => {
        if (performance.now() - started > SETUP_DEADLINE_MS) {
          throw new Error(`Setup error: data set not built within ${SETUP_DEADLINE_MS / 1000} s (${progress})`);
        }
      };

      const customerId = await createCustomer(app);
      for (let i = 0; i < TECHNICIANS; i += 1) {
        const technician = await registerTechnician(app, `Technician ${String(i + 1).padStart(3, '0')}`, [
          'general',
          OTHER_SKILLS[i % OTHER_SKILLS.length],
        ]);
        await setShifts(app, technician.id, weekdayShifts('07:00', '17:00'));
        ids.push(technician.id);
        checkDeadline(`${ids.length} of ${TECHNICIANS} technicians registered`);
      }
      let booked = 0;
      for (let j = 0; j < APPOINTMENTS_PER_TECHNICIAN; j += 1) {
        for (let i = 0; i < TECHNICIANS; i += 1) {
          const { start, end } = appointmentOf(i, j);
          const response = await app.inject(
            bookingRequest(ids[i], customerId, new Date(start).toISOString(), new Date(end).toISOString(), 'general'),
          );
          expect(response.statusCode).toBe(201);
          booked += 1;
          checkDeadline(`${booked} of ${APPOINTMENTS} appointments booked`);
        }
      }
    }

    beforeAll(async () => {
      app = buildApp();
      try {
        await buildDataSet();
      } catch (error) {
        setupError = error instanceof Error ? error : new Error(String(error));
      }
    }, SETUP_DEADLINE_MS + 60_000);

    afterAll(async () => {
      await app.close();
    });

    it(
      `answers within ${LIMIT_MS} ms (median) with ${TECHNICIANS} technicians and ${APPOINTMENTS} appointments`,
      async () => {
        if (setupError) {
          throw setupError;
        }
        const lookups = Array.from({ length: WARM_UP_REQUESTS + MEASURED_REQUESTS }, (_, q) => lookupOf(q));
        expect(new Set(lookups.map((lookup) => lookup.start)).size).toBe(lookups.length);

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
        for (const [q, lookup] of lookups.entries()) {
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
      MEASUREMENT_TIMEOUT_MS,
    );
  });
});

import { randomUUID } from 'node:crypto';
import { AcceptanceApp, TestUser, bearer, startApp } from '../t1/support/app.js';

describe('IMM-302 storage recalculation and storage status for administrators', () => {
  let app: AcceptanceApp;

  const recalculate = (id: string, token = app.admin.token) =>
    app.api.post(`/api/admin/users/${id}/storage/recalculate`).set(bearer(token));

  const uploadAll = async (user: TestUser, sizes: number[]) => {
    for (const size of sizes) {
      const { status } = await app.upload(user, size);
      expect(status).toBe(201);
    }
  };

  beforeAll(async () => {
    app = await startApp();
  });

  afterEach(async () => {
    await app?.restoreFreshConfig();
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('POST /api/admin/users/:id/storage/recalculate', () => {
    it('replaces a stored figure that is too high with the size of the uploaded files', async () => {
      const user = await app.createUser({ quotaSizeInBytes: 10_000 });
      await uploadAll(user, [1500, 2500]);
      await app.setStoredUsage(user, 9999);

      const { status, body } = await recalculate(user.id);
      expect(status).toBe(200);
      expect(body).toEqual({ usageInBytes: 4000, quotaInBytes: 10_000, usagePercentage: 40, status: 'ok' });

      const mine = await app.api.get('/api/users/me/storage').set(bearer(user.token));
      expect(mine.body.usageInBytes).toBe(4000);
      const asAdmin = await app.api.get(`/api/admin/users/${user.id}`).set(bearer(app.admin.token));
      expect(asAdmin.body.quotaUsageInBytes).toBe(4000);
    });

    it('replaces a stored figure that is too low', async () => {
      await app.setWarningThreshold(90);
      const user = await app.createUser({ quotaSizeInBytes: 10_000 });
      await uploadAll(user, [5000, 4500]);
      await app.setStoredUsage(user, 0);

      const { status, body } = await recalculate(user.id);
      expect(status).toBe(200);
      expect(body).toEqual({ usageInBytes: 9500, quotaInBytes: 10_000, usagePercentage: 95, status: 'warning' });
    });

    it('reports zero usage for a user without assets, and null quota fields for a user without a quota', async () => {
      const user = await app.createUser({ quotaSizeInBytes: null });
      await app.setStoredUsage(user, 5000);

      const { status, body } = await recalculate(user.id);
      expect(status).toBe(200);
      expect(body).toEqual({ usageInBytes: 0, quotaInBytes: null, usagePercentage: null, status: 'ok' });
    });

    it('only changes the figure of the requested user', async () => {
      const target = await app.createUser({ quotaSizeInBytes: 10_000 });
      const other = await app.createUser({ quotaSizeInBytes: 10_000 });
      await app.setStoredUsage(target, 777);
      await app.setStoredUsage(other, 888);

      expect((await recalculate(target.id)).status).toBe(200);
      expect(await app.storedUsage(target)).toBe(0);
      expect(await app.storedUsage(other)).toBe(888);
    });

    it('is only available to administrators and leaves the figure unchanged otherwise', async () => {
      const user = await app.createUser({ quotaSizeInBytes: 10_000 });
      await app.setStoredUsage(user, 1234);

      expect((await recalculate(user.id, user.token)).status).toBe(403);
      expect((await app.api.post(`/api/admin/users/${user.id}/storage/recalculate`)).status).toBe(401);
      expect(await app.storedUsage(user)).toBe(1234);
    });

    it('answers 400 "User not found" for an unknown user and 400 for an invalid id', async () => {
      const unknown = await recalculate(randomUUID());
      expect(unknown.status).toBe(400);
      expect(unknown.body.message).toBe('User not found');

      expect((await recalculate('not-a-uuid')).status).toBe(400);
    });
  });

  describe('storageStatus in the admin user views', () => {
    let ok: TestUser;
    let warning: TestUser;
    let exceeded: TestUser;
    let unlimited: TestUser;

    const list = async (query = '') => {
      const { status, body } = await app.api.get(`/api/admin/users${query}`).set(bearer(app.admin.token));
      expect(status).toBe(200);
      return body as Array<{ id: string; storageStatus: string }>;
    };

    beforeAll(async () => {
      ok = await app.createUserWithUsage(10_000, 8000);
      warning = await app.createUserWithUsage(10_000, 9100);
      exceeded = await app.createUserWithUsage(10_000, 10_000);
      unlimited = await app.createUserWithUsage(null, 50_000);
    });

    it('includes storageStatus for every user in GET /api/admin/users', async () => {
      await app.setWarningThreshold(90);
      const users = await list();
      const byId = new Map(users.map((user) => [user.id, user.storageStatus]));
      expect(byId.get(ok.id)).toBe('ok');
      expect(byId.get(warning.id)).toBe('warning');
      expect(byId.get(exceeded.id)).toBe('exceeded');
      expect(byId.get(unlimited.id)).toBe('ok');
      expect(byId.get(app.admin.id)).toBe('ok');
      for (const user of users) {
        expect(['ok', 'warning', 'exceeded']).toContain(user.storageStatus);
      }
    });

    it('includes storageStatus in GET /api/admin/users/:id', async () => {
      await app.setWarningThreshold(90);
      for (const [user, expected] of [
        [ok, 'ok'],
        [warning, 'warning'],
        [exceeded, 'exceeded'],
        [unlimited, 'ok'],
      ] as const) {
        const { status, body } = await app.api.get(`/api/admin/users/${user.id}`).set(bearer(app.admin.token));
        expect(status).toBe(200);
        expect(body.storageStatus).toBe(expected);
        expect(body.id).toBe(user.id);
      }
    });

    it('filters the list with ?storageStatus=', async () => {
      await app.setWarningThreshold(90);
      const warnings = await list('?storageStatus=warning');
      expect(warnings.map((user) => user.id)).toContain(warning.id);
      expect(warnings.every((user) => user.storageStatus === 'warning')).toBe(true);

      const exceededUsers = await list('?storageStatus=exceeded');
      expect(exceededUsers.map((user) => user.id)).toContain(exceeded.id);
      expect(exceededUsers.every((user) => user.storageStatus === 'exceeded')).toBe(true);

      const okUsers = (await list('?storageStatus=ok')).map((user) => user.id);
      expect(okUsers).toEqual(expect.arrayContaining([ok.id, unlimited.id, app.admin.id]));
      expect(okUsers).not.toContain(warning.id);
      expect(okUsers).not.toContain(exceeded.id);
    });

    it('rejects an unknown storageStatus filter with 400', async () => {
      const { status } = await app.api.get('/api/admin/users?storageStatus=full').set(bearer(app.admin.token));
      expect(status).toBe(400);
    });

    it('uses the configured warning threshold', async () => {
      await app.setWarningThreshold(90);
      expect((await list()).find((user) => user.id === ok.id)?.storageStatus).toBe('ok');

      const { status } = await app.updateConfig((config) => {
        config.user.quotaWarningThreshold = 75;
      });
      expect(status).toBe(200);

      const byId = new Map((await list()).map((user) => [user.id, user.storageStatus]));
      expect(byId.get(ok.id)).toBe('warning');
      expect((await list('?storageStatus=warning')).map((user) => user.id)).toEqual(
        expect.arrayContaining([ok.id, warning.id]),
      );
      const single = await app.api.get(`/api/admin/users/${ok.id}`).set(bearer(app.admin.token));
      expect(single.body.storageStatus).toBe('warning');
    });
  });
});

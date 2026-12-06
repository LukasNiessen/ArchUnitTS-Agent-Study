import { AcceptanceApp, TestUser, bearer, startApp } from './support/app.js';

describe('IMM-301 storage overview and warning threshold', () => {
  let app: AcceptanceApp;

  const storageOf = async (user: TestUser) => {
    const { status, body } = await app.api.get('/api/users/me/storage').set(bearer(user.token));
    expect(status).toBe(200);
    return body;
  };

  const userWith = (quotaSizeInBytes: number | null, usage: number) => app.createUserWithUsage(quotaSizeInBytes, usage);

  const threshold = async () => {
    const { status, body } = await app.api.get('/api/system-config').set(bearer(app.admin.token));
    expect(status).toBe(200);
    return body.user.quotaWarningThreshold;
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

  describe('GET /api/users/me/storage', () => {
    it('requires authentication', async () => {
      const { status } = await app.api.get('/api/users/me/storage');
      expect(status).toBe(401);
    });

    it('reports a user without a quota as unlimited and ok', async () => {
      const user = await userWith(null, 12_345);
      expect(await storageOf(user)).toEqual({
        usageInBytes: 12_345,
        quotaInBytes: null,
        usagePercentage: null,
        status: 'ok',
      });
    });

    it('reports usage below the warning threshold as ok', async () => {
      await app.setWarningThreshold(90);
      const user = await userWith(10_000, 5000);
      expect(await storageOf(user)).toEqual({ usageInBytes: 5000, quotaInBytes: 10_000, usagePercentage: 50, status: 'ok' });
    });

    it('reports usage exactly at the threshold (90 %) as warning', async () => {
      await app.setWarningThreshold(90);
      const user = await userWith(10_000, 9000);
      expect(await storageOf(user)).toEqual({ usageInBytes: 9000, quotaInBytes: 10_000, usagePercentage: 90, status: 'warning' });
    });

    it('reports usage above the threshold but below the quota as warning', async () => {
      await app.setWarningThreshold(90);
      const user = await userWith(10_000, 9200);
      expect(await storageOf(user)).toEqual({ usageInBytes: 9200, quotaInBytes: 10_000, usagePercentage: 92, status: 'warning' });
    });

    it('reports usage equal to the quota as exceeded', async () => {
      const user = await userWith(10_000, 10_000);
      expect(await storageOf(user)).toEqual({
        usageInBytes: 10_000,
        quotaInBytes: 10_000,
        usagePercentage: 100,
        status: 'exceeded',
      });
    });

    it('rounds the percentage to one decimal place', async () => {
      const third = await userWith(3000, 1000);
      const twoThirds = await userWith(3000, 2000);
      expect((await storageOf(third)).usagePercentage).toBe(33.3);
      expect((await storageOf(twoThirds)).usagePercentage).toBe(66.7);
    });

    it('reflects the stored usage figure of the user', async () => {
      const user = await userWith(10_000, 4000);
      expect(await app.storedUsage(user)).toBe(4000);
      expect((await storageOf(user)).usageInBytes).toBe(4000);
    });

    it('works for administrators too', async () => {
      expect(await storageOf(app.admin)).toEqual({ usageInBytes: 0, quotaInBytes: null, usagePercentage: null, status: 'ok' });
    });
  });

  describe('user.quotaWarningThreshold', () => {
    it('defaults to 90', async () => {
      expect(app.freshConfig.user.quotaWarningThreshold).toBe(90);
      const { status, body } = await app.api.get('/api/system-config/defaults').set(bearer(app.admin.token));
      expect(status).toBe(200);
      expect(body.user.quotaWarningThreshold).toBe(90);
    });

    it.each([49, 100, 0, 75.5, '80', null])('rejects %j with 400 and keeps the stored value', async (value) => {
      await app.setWarningThreshold(85);
      const before = await threshold();
      expect(before).toBe(85);

      const { status } = await app.updateConfig((config) => {
        config.user.quotaWarningThreshold = value;
      });
      expect(status).toBe(400);
      expect(await threshold()).toBe(before);
    });

    it('accepts the bounds 50 and 99', async () => {
      for (const value of [50, 99]) {
        const { status } = await app.updateConfig((config) => {
          config.user.quotaWarningThreshold = value;
        });
        expect(status).toBe(200);
        expect(await threshold()).toBe(value);
      }
    });

    it('applies a changed threshold to the storage overview right away', async () => {
      await app.setWarningThreshold(90);
      const above = await userWith(10_000, 8000);
      const below = await userWith(10_000, 7400);
      expect((await storageOf(above)).status).toBe('ok');

      const { status } = await app.updateConfig((config) => {
        config.user.quotaWarningThreshold = 75;
      });
      expect(status).toBe(200);

      expect(await storageOf(above)).toEqual({ usageInBytes: 8000, quotaInBytes: 10_000, usagePercentage: 80, status: 'warning' });
      expect(await storageOf(below)).toEqual({ usageInBytes: 7400, quotaInBytes: 10_000, usagePercentage: 74, status: 'ok' });
    });
  });
});

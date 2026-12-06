import { AcceptanceApp, TestUser, bearer, startApp } from '../t1/support/app.js';

describe('IMM-304 storage overview for 0-byte quotas and usage above the quota', () => {
  let app: AcceptanceApp;

  const userWith = async (quotaSizeInBytes: number | null, usage: number) => {
    const user = await app.createUser({ quotaSizeInBytes });
    await app.setStoredUsage(user.id, usage);
    return user;
  };

  const storageOf = async (user: TestUser) => {
    const { status, body } = await app.api.get('/api/users/me/storage').set(bearer(user.token));
    expect(status).toBe(200);
    return body;
  };

  beforeAll(async () => {
    app = await startApp();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('reports a 0-byte quota without usage as 100 % and exceeded', async () => {
    const user = await userWith(0, 0);
    expect(await storageOf(user)).toEqual({ usageInBytes: 0, quotaInBytes: 0, usagePercentage: 100, status: 'exceeded' });
  });

  it('reports a 0-byte quota with usage as 100 % and exceeded', async () => {
    const user = await userWith(0, 500);
    expect(await storageOf(user)).toEqual({ usageInBytes: 500, quotaInBytes: 0, usagePercentage: 100, status: 'exceeded' });
  });

  it('reports percentages above 100 without capping them', async () => {
    const over = await userWith(8000, 9000);
    expect(await storageOf(over)).toEqual({ usageInBytes: 9000, quotaInBytes: 8000, usagePercentage: 112.5, status: 'exceeded' });
    const farOver = await userWith(3000, 10_000);
    expect((await storageOf(farOver)).usagePercentage).toBe(333.3);
  });

  it('shows a 0-byte quota as exceeded in the admin user views and filter', async () => {
    const user = await userWith(0, 0);
    const single = await app.api.get(`/api/admin/users/${user.id}`).set(bearer(app.admin.token));
    expect(single.status).toBe(200);
    expect(single.body.storageStatus).toBe('exceeded');

    const exceeded = await app.api.get('/api/admin/users?storageStatus=exceeded').set(bearer(app.admin.token));
    expect(exceeded.body.map((entry: { id: string }) => entry.id)).toContain(user.id);
    const ok = await app.api.get('/api/admin/users?storageStatus=ok').set(bearer(app.admin.token));
    expect(ok.body.map((entry: { id: string }) => entry.id)).not.toContain(user.id);
  });

  it('reports a 0-byte quota as 100 % and exceeded after a recalculation', async () => {
    const user = await userWith(0, 300);
    const { status, body } = await app.api
      .post(`/api/admin/users/${user.id}/storage/recalculate`)
      .set(bearer(app.admin.token));
    expect(status).toBe(200);
    expect(body).toEqual({ usageInBytes: 0, quotaInBytes: 0, usagePercentage: 100, status: 'exceeded' });
  });

  it('rejects uploads of users with a 0-byte quota', async () => {
    const user = await userWith(0, 0);
    const { status, body } = await app.upload(user, 10);
    expect(status).toBe(413);
    expect(body).toEqual({ message: 'Storage quota exceeded', usageInBytes: 0, quotaInBytes: 0 });
  });
});

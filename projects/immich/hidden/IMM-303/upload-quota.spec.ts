import { randomBytes } from 'node:crypto';
import { AcceptanceApp, TestUser, bearer, startApp } from '../t1/support/app.js';

describe('IMM-303 uploads and the storage quota', () => {
  let app: AcceptanceApp;

  const assetCount = async (user: TestUser) => {
    const { status, body } = await app.api.get(`/api/admin/users/${user.id}/statistics`).set(bearer(app.admin.token));
    expect(status).toBe(200);
    return body.total as number;
  };

  const accepted = async (user: TestUser, content: number | Buffer) => {
    const response = await app.upload(user, content);
    expect(response.status).toBe(201);
    return response.body.id as string;
  };

  beforeAll(async () => {
    app = await startApp();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('rejects an upload that would exceed the quota with 413 and the usage figures', async () => {
    const user = await app.createUser({ quotaSizeInBytes: 10_000 });
    await accepted(user, 4000);
    await accepted(user, 4000);

    const { status, body } = await app.upload(user, 3000);
    expect(status).toBe(413);
    expect(body).toEqual({ message: 'Storage quota exceeded', usageInBytes: 8000, quotaInBytes: 10_000 });
  });

  it('leaves usage and assets unchanged after a rejected upload', async () => {
    const user = await app.createUser({ quotaSizeInBytes: 10_000 });
    await accepted(user, 6000);

    expect((await app.upload(user, 4001)).status).toBe(413);
    expect(await assetCount(user)).toBe(1);
    expect(await app.getStoredUsage(user.id)).toBe(6000);
    const storage = await app.api.get('/api/users/me/storage').set(bearer(user.token));
    expect(storage.body.usageInBytes).toBe(6000);
  });

  it('accepts an upload that brings the usage exactly to the quota', async () => {
    const user = await app.createUser({ quotaSizeInBytes: 10_000 });
    await accepted(user, 7000);
    await accepted(user, 3000);

    expect(await app.getStoredUsage(user.id)).toBe(10_000);
    expect(await assetCount(user)).toBe(2);
    expect((await app.upload(user, 1)).status).toBe(413);
  });

  it('answers a re-upload of an existing file as a duplicate even when the quota is used up', async () => {
    const user = await app.createUser({ quotaSizeInBytes: 10_000 });
    const content = randomBytes(5000);
    const id = await accepted(user, content);
    await accepted(user, 5000);

    const { status, body } = await app.upload(user, content);
    expect(status).toBe(200);
    expect(body).toEqual({ status: 'duplicate', id });
    expect(await assetCount(user)).toBe(2);
  });

  it('decides on the actual size of the uploaded files when the stored figure is too low', async () => {
    const user = await app.createUser({ quotaSizeInBytes: 10_000 });
    await accepted(user, 4500);
    await accepted(user, 4500);
    await app.setStoredUsage(user.id, 0);

    const { status, body } = await app.upload(user, 2000);
    expect(status).toBe(413);
    expect(body).toEqual({ message: 'Storage quota exceeded', usageInBytes: 9000, quotaInBytes: 10_000 });
    expect(await assetCount(user)).toBe(2);
  });

  it('decides on the actual size of the uploaded files when the stored figure is too high', async () => {
    const user = await app.createUser({ quotaSizeInBytes: 10_000 });
    await accepted(user, 2000);
    await app.setStoredUsage(user.id, 9900);

    expect((await app.upload(user, 3000)).status).toBe(201);
    expect(await assetCount(user)).toBe(2);
  });

  it('does not limit users without a quota', async () => {
    const user = await app.createUser({ quotaSizeInBytes: null });
    await app.setStoredUsage(user.id, 1_000_000_000_000);
    await accepted(user, 20_000);
  });
});

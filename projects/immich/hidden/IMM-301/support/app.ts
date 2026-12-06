/**
 * Black-box API harness. Boots the workspace's own production API module (`ApiModule` from src/app.module.ts) the way
 * src/workers/api.ts does: same Nest application options, the same `configureExpress()` HTTP setup and listening
 * server, the same module lifecycle (`AppBootstrap`, `ConfigInit`, ...), and the server migrates its own empty database
 * on startup as in production. Every spec file gets its own database, media folder and server.
 *
 * Only infrastructure that needs an external service is replaced:
 * - the BullMQ queues (Redis): jobs are accepted and dropped; the API worker never runs jobs itself
 * - the Redis socket.io adapter: plain in-process socket.io instead
 * - websocket events, telemetry, machine learning, image processing (native addon) and exiftool: inert stand-ins
 * Everything is observed through HTTP only; SQL is used for one setup step (see `setStoredUsage`).
 */
import { getQueueToken } from '@nestjs/bullmq';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import request from 'supertest';
import { inject, vi } from 'vitest';

vi.mock('src/middleware/websocket.adapter.js', async () => {
  const { IoAdapter } = await import('@nestjs/platform-socket.io');
  return { WebSocketAdapter: IoAdapter };
});

const PASSWORD = 'acceptance-password';

/** Any property is a no-op function (nested objects too); never thenable. */
const inert = (): any => {
  const member = (): any => {
    const children = new Map<PropertyKey, unknown>();
    return new Proxy(() => undefined, {
      get: (_target, prop) => {
        if (prop === 'then' || typeof prop === 'symbol') {
          return undefined;
        }
        if (!children.has(prop)) {
          children.set(prop, member());
        }
        return children.get(prop);
      },
      apply: () => undefined,
    });
  };
  const cache = new Map<PropertyKey, unknown>();
  return new Proxy(
    {},
    {
      get: (_target, prop) => {
        if (prop === 'then' || typeof prop === 'symbol') {
          return undefined;
        }
        if (prop === 'constructor') {
          return Object;
        }
        if (!cache.has(prop)) {
          cache.set(prop, member());
        }
        return cache.get(prop);
      },
    },
  );
};

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });

const createDatabase = async (): Promise<string> => {
  const serverUrl = inject('acceptanceServerUrl');
  const name = `acceptance_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
  const admin = postgres(serverUrl, { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end();
  }
  return serverUrl.replace(/\/postgres$/, `/${name}`);
};

/** Boots the API server like src/workers/api.ts, with infrastructure overrides; returns the listening application. */
const bootApiServer = async (): Promise<NestExpressApplication> => {
  const { ApiModule } = await import('src/app.module.js');
  const { configureExpress, configureTelemetry } = await import('src/app.common.js');
  const { ApiService } = await import('src/services/api.service.js');
  const { AppRepository } = await import('src/repositories/app.repository.js');
  const { ConfigRepository } = await import('src/repositories/config.repository.js');
  const { MachineLearningRepository } = await import('src/repositories/machine-learning.repository.js');
  const { MediaRepository } = await import('src/repositories/media.repository.js');
  const { MetadataRepository } = await import('src/repositories/metadata.repository.js');
  const { TelemetryRepository } = await import('src/repositories/telemetry.repository.js');
  const { WebsocketRepository } = await import('src/repositories/websocket.repository.js');

  configureTelemetry();

  let builder = Test.createTestingModule({ imports: [ApiModule] }, { moduleIdGeneratorAlgorithm: 'deep-hash' });
  for (const { name } of new ConfigRepository().getEnv().bull.queues) {
    builder = builder.overrideProvider(getQueueToken(name)).useValue(inert());
  }
  for (const Repository of [
    MachineLearningRepository,
    MediaRepository,
    MetadataRepository,
    TelemetryRepository,
    WebsocketRepository,
  ]) {
    builder = builder.overrideProvider(Repository).useValue(inert());
  }
  const moduleRef = await builder.compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>({
    bufferLogs: true,
    bodyParser: false,
    routeConflictPolicy: { duplicate: 'error' },
    routeResolutionStrategy: 'specificity',
  } as any);
  app.get(AppRepository).setCloseFn(() => app.close());
  try {
    await configureExpress(app, { ssr: ApiService });
  } catch (error) {
    await app.close().catch(() => {});
    throw error;
  }
  return app;
};

export type TestUser = { id: string; email: string; token: string };

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export interface AcceptanceApp {
  api: ReturnType<typeof request>;
  admin: TestUser;
  /** The system config as the freshly started server reported it, before any test changed it. */
  freshConfig: any;
  /** Creates a user through the admin API and logs in as that user. */
  createUser: (options?: { quotaSizeInBytes?: number | null; name?: string }) => Promise<TestUser>;
  /**
   * Creates a user who uploads one photo of `usageInBytes` bytes while they have no quota, then gets the quota through
   * the admin API (so usage may exceed it); checks that GET /api/users/me reports that usage.
   */
  createUserWithUsage: (quotaSizeInBytes: number | null, usageInBytes: number) => Promise<TestUser>;
  /**
   * Sets a user's stored usage figure to a value that does not match their files (there is no API for that), then
   * checks through GET /api/admin/users/:id that the server reports exactly that figure.
   */
  setStoredUsage: (user: TestUser, bytes: number) => Promise<void>;
  /** The stored usage figure, as reported by GET /api/users/me for that user. */
  storedUsage: (user: TestUser) => Promise<number>;
  /** Uploads a new photo with `size` random bytes (or the given bytes). */
  upload: (user: TestUser, content: number | Buffer) => Promise<request.Response>;
  /** Reads the system config through the API, applies `change` and saves it. */
  updateConfig: (change: (config: any) => void) => Promise<request.Response>;
  /** Saves user.quotaWarningThreshold through the API and expects the server to accept it. */
  setWarningThreshold: (value: number) => Promise<void>;
  /** Saves the config the server started with again. */
  restoreFreshConfig: () => Promise<void>;
  close: () => Promise<void>;
}

let userCounter = 0;

export const startApp = async (): Promise<AcceptanceApp> => {
  const url = await createDatabase();
  const mediaLocation = mkdtempSync(join(tmpdir(), 'immich-acceptance-'));
  Object.assign(process.env, {
    DB_URL: url,
    IMMICH_MEDIA_LOCATION: mediaLocation,
    IMMICH_HOST: '127.0.0.1',
    IMMICH_PORT: String(await freePort()),
  });

  let app: NestExpressApplication;
  try {
    app = await bootApiServer();
  } catch (error: any) {
    if (error?.code !== 'EADDRINUSE') {
      throw error;
    }
    // another process took the port in the meantime: boot once more, with a fresh module graph and another port
    process.env.IMMICH_PORT = String(await freePort());
    vi.resetModules();
    app = await bootApiServer();
  }

  const api = request(app.getHttpServer());
  const sql = postgres(url, { max: 1, onnotice: () => {} });

  const login = async (email: string): Promise<string> => {
    const { status, body } = await api.post('/api/auth/login').send({ email, password: PASSWORD });
    if (status !== 201) {
      throw new Error(`login failed for ${email}: ${status} ${JSON.stringify(body)}`);
    }
    return body.accessToken;
  };

  const adminEmail = 'admin@acceptance.test';
  const signUp = await api
    .post('/api/auth/admin-sign-up')
    .send({ email: adminEmail, password: PASSWORD, name: 'Admin' });
  if (signUp.status !== 201) {
    throw new Error(`admin sign-up failed: ${signUp.status} ${JSON.stringify(signUp.body)}`);
  }
  const admin: TestUser = { id: signUp.body.id, email: adminEmail, token: await login(adminEmail) };

  const readConfig = async () => {
    const { status, body } = await api.get('/api/system-config').set(bearer(admin.token));
    if (status !== 200) {
      throw new Error(`reading the system config failed: ${status} ${JSON.stringify(body)}`);
    }
    return body;
  };
  const freshConfig = await readConfig();

  const createUser: AcceptanceApp['createUser'] = async ({ quotaSizeInBytes = null, name } = {}) => {
    const email = `user${++userCounter}-${randomUUID().slice(0, 8)}@acceptance.test`;
    const { status, body } = await api
      .post('/api/admin/users')
      .set(bearer(admin.token))
      .send({ email, password: PASSWORD, name: name ?? email, quotaSizeInBytes, shouldChangePassword: false });
    if (status !== 201) {
      throw new Error(`user creation failed: ${status} ${JSON.stringify(body)}`);
    }
    return { id: body.id, email, token: await login(email) };
  };

  const setStoredUsage: AcceptanceApp['setStoredUsage'] = async (user, bytes) => {
    await sql`update "user" set "quotaUsageInBytes" = ${bytes} where "id" = ${user.id}`;
    const { status, body } = await api.get(`/api/admin/users/${user.id}`).set(bearer(admin.token));
    if (status !== 200 || body.quotaUsageInBytes !== bytes) {
      throw new Error(
        `setup: the server does not report the stored usage that was set (${bytes}): ${status} ${JSON.stringify(body)}`,
      );
    }
  };

  const storedUsage: AcceptanceApp['storedUsage'] = async (user) => {
    const { status, body } = await api.get('/api/users/me').set(bearer(user.token));
    if (status !== 200) {
      throw new Error(`GET /api/users/me failed: ${status} ${JSON.stringify(body)}`);
    }
    return body.quotaUsageInBytes;
  };

  const upload: AcceptanceApp['upload'] = (user, content) => {
    const bytes = typeof content === 'number' ? randomBytes(content) : content;
    const now = new Date().toISOString();
    return api
      .post('/api/assets')
      .set(bearer(user.token))
      .attach('assetData', bytes, `${randomUUID()}.jpg`)
      .field('fileCreatedAt', now)
      .field('fileModifiedAt', now);
  };

  const createUserWithUsage: AcceptanceApp['createUserWithUsage'] = async (quotaSizeInBytes, usageInBytes) => {
    const user = await createUser({ quotaSizeInBytes: null });
    if (usageInBytes > 0) {
      const { status, body } = await upload(user, usageInBytes);
      if (status !== 201) {
        throw new Error(`setup: uploading ${usageInBytes} bytes failed: ${status} ${JSON.stringify(body)}`);
      }
    }
    if (quotaSizeInBytes !== null) {
      const { status, body } = await api
        .put(`/api/admin/users/${user.id}`)
        .set(bearer(admin.token))
        .send({ quotaSizeInBytes });
      if (status !== 200) {
        throw new Error(`setup: setting the quota failed: ${status} ${JSON.stringify(body)}`);
      }
    }
    const usage = await storedUsage(user);
    if (usage !== usageInBytes) {
      throw new Error(`setup: expected a stored usage of ${usageInBytes} after the upload, the server reports ${usage}`);
    }
    return user;
  };

  const updateConfig: AcceptanceApp['updateConfig'] = async (change) => {
    const config = structuredClone(await readConfig());
    change(config);
    return api.put('/api/system-config').set(bearer(admin.token)).send(config);
  };

  const setWarningThreshold: AcceptanceApp['setWarningThreshold'] = async (value) => {
    const { status, body } = await updateConfig((config) => {
      config.user.quotaWarningThreshold = value;
    });
    if (status !== 200) {
      throw new Error(`saving quotaWarningThreshold=${value} failed: ${status} ${JSON.stringify(body)}`);
    }
  };

  const restoreFreshConfig: AcceptanceApp['restoreFreshConfig'] = async () => {
    const { status, body } = await api.put('/api/system-config').set(bearer(admin.token)).send(freshConfig);
    if (status !== 200) {
      throw new Error(`restoring the system config failed: ${status} ${JSON.stringify(body)}`);
    }
  };

  return {
    api,
    admin,
    freshConfig,
    createUser,
    createUserWithUsage,
    setStoredUsage,
    storedUsage,
    upload,
    updateConfig,
    setWarningThreshold,
    restoreFreshConfig,
    close: async () => {
      await app.close();
      await sql.end({ timeout: 1 });
      rmSync(mediaLocation, { recursive: true, force: true });
    },
  };
};

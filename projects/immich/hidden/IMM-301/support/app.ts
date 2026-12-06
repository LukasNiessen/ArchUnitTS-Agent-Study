/**
 * Black-box API harness: the real controllers, services and repositories of the workspace (as registered in the
 * controllers/services/repositories indexes, like the API module does) against a real Postgres database cloned per spec
 * file. Only infrastructure without a local backend (job queue, cron, websockets, telemetry, machine learning, exiftool,
 * image processing, e-mail, outbound HTTP, child processes, backups orchestrator) is replaced by inert stand-ins.
 */
import { YuccaService } from '@futo-org/backups-orchestrator-api';
import { registerSchemas } from '@immich/nestjs-standard-schema';
import { INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { json } from 'body-parser';
import cookieParser from 'cookie-parser';
import { Kysely, sql } from 'kysely';
import { ClsModule } from 'nestjs-cls';
import { KyselyModule } from 'nestjs-kysely';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { IWorker } from 'src/constants.js';
import { controllers } from 'src/controllers/index.js';
import { StorageCore } from 'src/cores/storage.core.js';
import { ImmichWorker } from 'src/enum.js';
import { AuthGuard } from 'src/middleware/auth.guard.js';
import { ErrorInterceptor } from 'src/middleware/error.interceptor.js';
import { FileUploadInterceptor } from 'src/middleware/file-upload.interceptor.js';
import { GlobalExceptionFilter } from 'src/middleware/global-exception.filter.js';
import { GlobalValidationPipe } from 'src/middleware/global-validation.pipe.js';
import { ConfigRepository } from 'src/repositories/config.repository.js';
import { CronRepository } from 'src/repositories/cron.repository.js';
import { EmailRepository } from 'src/repositories/email.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { repositories } from 'src/repositories/index.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { MachineLearningRepository } from 'src/repositories/machine-learning.repository.js';
import { MediaRepository } from 'src/repositories/media.repository.js';
import { MetadataRepository } from 'src/repositories/metadata.repository.js';
import { ProcessRepository } from 'src/repositories/process.repository.js';
import { ServerInfoRepository } from 'src/repositories/server-info.repository.js';
import { TelemetryRepository } from 'src/repositories/telemetry.repository.js';
import { WebsocketRepository } from 'src/repositories/websocket.repository.js';
import { services } from 'src/services/index.js';
import { getKyselyConfig } from 'src/utils/database.js';
import request from 'supertest';
import { inject } from 'vitest';

const TEMPLATE_DB = 'acceptance_template';
const PASSWORD = 'acceptance-password';

const INERT_REPOSITORIES = [
  CronRepository,
  EmailRepository,
  JobRepository,
  MachineLearningRepository,
  MediaRepository,
  MetadataRepository,
  ProcessRepository,
  ServerInfoRepository,
  TelemetryRepository,
  WebsocketRepository,
];

/** Any property is a no-op function (nested objects too); never thenable. */
const inert = (): any => {
  const cache = new Map<PropertyKey, unknown>();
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

const createDatabase = async (): Promise<string> => {
  const templateUrl = inject('acceptanceDatabaseUrl');
  const name = `acceptance_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
  const admin = postgres(templateUrl.replace(`/${TEMPLATE_DB}`, '/postgres'), { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`CREATE DATABASE ${name} WITH TEMPLATE ${TEMPLATE_DB} OWNER postgres`);
  } finally {
    await admin.end();
  }
  return templateUrl.replace(`/${TEMPLATE_DB}`, `/${name}`);
};

export type TestUser = { id: string; email: string; token: string };

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export interface AcceptanceApp {
  api: ReturnType<typeof request>;
  db: Kysely<any>;
  admin: TestUser;
  /** Creates a user through the admin API and logs in as that user. */
  createUser: (options?: { quotaSizeInBytes?: number | null; name?: string }) => Promise<TestUser>;
  /** Overwrites the stored usage figure (the server keeps it as a running total). */
  setStoredUsage: (userId: string, bytes: number) => Promise<void>;
  getStoredUsage: (userId: string) => Promise<number>;
  /** Uploads a new photo with `size` random bytes (or the given bytes). */
  upload: (user: TestUser, content: number | Buffer) => Promise<request.Response>;
  /** Reads the system config through the API, applies `change` and saves it. */
  updateConfig: (change: (config: any) => void) => Promise<request.Response>;
  close: () => Promise<void>;
}

let userCounter = 0;

export const startApp = async (): Promise<AcceptanceApp> => {
  const url = await createDatabase();
  const mediaLocation = mkdtempSync(join(tmpdir(), 'immich-acceptance-'));
  process.env.IMMICH_MEDIA_LOCATION = mediaLocation;
  StorageCore.setMediaLocation(mediaLocation);

  const { cls } = new ConfigRepository().getEnv();
  registerSchemas({ controllers });

  let builder = Test.createTestingModule({
    imports: [ClsModule.forRoot(cls.config), KyselyModule.forRoot(getKyselyConfig({ connectionType: 'url', url }))],
    controllers: [...controllers],
    providers: [
      ...repositories,
      ...services,
      FileUploadInterceptor,
      GlobalExceptionFilter,
      { provide: APP_FILTER, useClass: GlobalExceptionFilter },
      { provide: APP_PIPE, useClass: GlobalValidationPipe },
      { provide: APP_INTERCEPTOR, useClass: ErrorInterceptor },
      { provide: APP_GUARD, useClass: AuthGuard },
      { provide: IWorker, useValue: ImmichWorker.Api },
      // the backups orchestrator module is not loaded; its service is an optional dependency
      { provide: YuccaService, useValue: inert() },
    ],
  });
  for (const Repository of INERT_REPOSITORIES) {
    builder = builder.overrideProvider(Repository).useValue(inert());
  }
  const moduleRef = await builder.compile();

  const app: INestApplication = moduleRef.createNestApplication({
    bodyParser: false,
    routeConflictPolicy: { duplicate: 'error' },
    routeResolutionStrategy: 'specificity',
  } as any);
  app.use(cookieParser());
  app.use(json({ limit: '10mb' }));
  app.setGlobalPrefix('api');
  await app.init();
  app.get(EventRepository).setup({ services });

  const api = request(app.getHttpServer());
  const db = new Kysely<any>(getKyselyConfig({ connectionType: 'url', url }));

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

  const setStoredUsage: AcceptanceApp['setStoredUsage'] = async (userId, bytes) => {
    await sql`update "user" set "quotaUsageInBytes" = ${bytes} where "id" = ${userId}`.execute(db);
  };

  const getStoredUsage: AcceptanceApp['getStoredUsage'] = async (userId) => {
    const { rows } = await sql<{ usage: string }>`select "quotaUsageInBytes" as usage from "user" where "id" = ${userId}`.execute(
      db,
    );
    return Number(rows[0].usage);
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

  const updateConfig: AcceptanceApp['updateConfig'] = async (change) => {
    const current = await api.get('/api/system-config').set(bearer(admin.token));
    if (current.status !== 200) {
      throw new Error(`reading the system config failed: ${current.status}`);
    }
    const config = structuredClone(current.body);
    change(config);
    return api.put('/api/system-config').set(bearer(admin.token)).send(config);
  };

  return {
    api,
    db,
    admin,
    createUser,
    setStoredUsage,
    getStoredUsage,
    upload,
    updateConfig,
    close: async () => {
      await app.close();
      await db.destroy();
      rmSync(mediaLocation, { recursive: true, force: true });
    },
  };
};

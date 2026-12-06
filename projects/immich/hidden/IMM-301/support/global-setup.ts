import postgres from 'postgres';
import type { TestProject } from 'vitest/node';

/** A container that outlives its run (killed evaluator, no reaper) stops itself after this many seconds. */
const MAX_CONTAINER_SECONDS = 1800;
/** Generous on purpose: the host may be busy with many other jobs. */
const STARTUP_TIMEOUT_MS = 300_000;

const answersSelect1 = async (url: string): Promise<boolean> => {
  const sql = postgres(url, { max: 1, connect_timeout: 5, idle_timeout: 1, onnotice: () => {} });
  try {
    await sql`SELECT 1`;
    return true;
  } catch {
    return false;
  } finally {
    await sql.end({ timeout: 1 }).catch(() => {});
  }
};

/**
 * One Postgres container per run (runs may execute concurrently). Every spec file creates its own empty database in
 * it; the server migrates that database itself while booting, as it does in production.
 */
export default async function setup(project: TestProject) {
  process.env.TESTCONTAINERS_RYUK_DISABLED ??= 'true';
  const { GenericContainer, Wait } = await import('testcontainers');
  const started = Date.now();
  const container = await new GenericContainer('ghcr.io/immich-app/postgres:14-vectorchord0.4.3')
    .withExposedPorts(5432)
    .withEnvironment({ POSTGRES_PASSWORD: 'postgres', POSTGRES_USER: 'postgres', POSTGRES_DB: 'postgres' })
    .withEntrypoint(['timeout', String(MAX_CONTAINER_SECONDS), '/usr/local/bin/immich-docker-entrypoint.sh'])
    .withCommand([
      'postgres',
      '-c',
      'shared_preload_libraries=vchord.so',
      '-c',
      'shared_buffers=128MB',
      '-c',
      'max_connections=300',
      '-c',
      'fsync=off',
      '-c',
      'full_page_writes=off',
      '-c',
      'synchronous_commit=off',
      '-c',
      'config_file=/var/lib/postgresql/data/postgresql.conf',
    ])
    .withLabels({ 'immich.acceptance': 'true' })
    .withAutoRemove(true)
    .withStartupTimeout(STARTUP_TIMEOUT_MS)
    .withWaitStrategy(Wait.forListeningPorts())
    .start();

  const url = `postgres://postgres:postgres@${container.getHost()}:${container.getMappedPort(5432)}/postgres`;
  try {
    while (!(await answersSelect1(url))) {
      if (Date.now() - started > STARTUP_TIMEOUT_MS) {
        throw new Error(`Postgres did not answer SELECT 1 within ${STARTUP_TIMEOUT_MS / 1000} s`);
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  } catch (error) {
    await container.stop({ timeout: 1 });
    throw error;
  }

  project.provide('acceptanceServerUrl', url);
  console.log(`acceptance database server ready in ${Date.now() - started} ms`);

  return async () => {
    await container.stop({ timeout: 1 });
  };
}

declare module 'vitest' {
  export interface ProvidedContext {
    acceptanceServerUrl: string;
  }
}

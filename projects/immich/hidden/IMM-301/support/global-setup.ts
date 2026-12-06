import { Kysely } from 'kysely';
import { ConfigRepository } from 'src/repositories/config.repository.js';
import { DatabaseRepository } from 'src/repositories/database.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { DB } from 'src/schema/index.js';
import { getKyselyConfig } from 'src/utils/database.js';
import type { TestProject } from 'vitest/node';

export const TEMPLATE_DB = 'acceptance_template';
/** A container that outlives its run (killed evaluator, no reaper) stops itself after this many seconds. */
const MAX_CONTAINER_SECONDS = 1800;

/**
 * One Postgres container per run (runs may execute concurrently), migrated with the workspace's own migrations into a
 * template database; every spec file clones its own database from it.
 */
export default async function setup(project: TestProject) {
  process.env.TESTCONTAINERS_RYUK_DISABLED ??= 'true';
  const { GenericContainer, Wait } = await import('testcontainers');
  const started = Date.now();
  const container = await new GenericContainer('ghcr.io/immich-app/postgres:14-vectorchord0.4.3')
    .withExposedPorts(5432)
    .withEnvironment({ POSTGRES_PASSWORD: 'postgres', POSTGRES_USER: 'postgres', POSTGRES_DB: TEMPLATE_DB })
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
    .withStartupTimeout(180_000)
    .withWaitStrategy(Wait.forLogMessage('database system is ready to accept connections', 2))
    .start();

  const url = `postgres://postgres:postgres@${container.getHost()}:${container.getMappedPort(5432)}/${TEMPLATE_DB}`;
  try {
    const db = new Kysely<DB>(getKyselyConfig({ connectionType: 'url', url }));
    await new DatabaseRepository(db, LoggingRepository.create(), new ConfigRepository()).runMigrations();
    await db.destroy();
  } catch (error) {
    await container.stop({ timeout: 1 });
    throw error;
  }

  project.provide('acceptanceDatabaseUrl', url);
  console.log(`acceptance database ready in ${Date.now() - started} ms`);

  return async () => {
    await container.stop({ timeout: 1 });
  };
}

declare module 'vitest' {
  export interface ProvidedContext {
    acceptanceDatabaseUrl: string;
  }
}

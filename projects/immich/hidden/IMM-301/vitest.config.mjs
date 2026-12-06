import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// copied to <workspace>/test/acceptance/t1/ next to the other tickets' folders (t2, t3, ...)
const here = dirname(fileURLToPath(import.meta.url));
const serverRoot = resolve(here, '../../..');

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    name: 'server:acceptance',
    root: serverRoot,
    globals: true,
    include: ['test/acceptance/**/*.spec.ts'],
    globalSetup: [resolve(here, 'support/global-setup.ts')],
    maxWorkers: 2,
    testTimeout: 60_000,
    hookTimeout: 180_000,
    env: {
      TZ: 'UTC',
      IMMICH_LOG_LEVEL: 'fatal',
    },
  },
  plugins: [swc.vite()],
});

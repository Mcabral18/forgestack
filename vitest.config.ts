import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Tests import @forgestack/shared from source, so no build step is needed before running them.
const sharedSource = fileURLToPath(new URL('./packages/shared/src/index.ts', import.meta.url));
const resolve = { alias: { '@forgestack/shared': sharedSource } };

export default defineConfig({
  test: {
    projects: [
      {
        resolve,
        test: {
          name: 'shared',
          root: './packages/shared',
          include: ['src/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        resolve,
        test: {
          name: 'api-unit',
          root: './apps/api',
          include: ['src/**/*.test.ts', 'test/unit/**/*.test.ts'],
          environment: 'node',
          testTimeout: 20_000,
        },
      },
      {
        resolve,
        test: {
          name: 'api-integration',
          root: './apps/api',
          include: ['test/integration/**/*.int.test.ts'],
          setupFiles: ['./test/integration/setup.ts'],
          environment: 'node',
          // Integration tests share one database: run files sequentially.
          fileParallelism: false,
          testTimeout: 20_000,
        },
      },
      {
        resolve,
        test: {
          name: 'web',
          root: './apps/web',
          include: ['src/**/*.test.{ts,tsx}'],
          // Approved 2026-12-10: Testing Library + jsdom for component tests.
          environment: 'jsdom',
          setupFiles: ['./src/test/setup.ts'],
        },
      },
    ],
  },
});

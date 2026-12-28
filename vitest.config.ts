import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Keep pino output out of test runs
    env: { LOG_LEVEL: 'silent' },
    testTimeout: 15000
  }
});

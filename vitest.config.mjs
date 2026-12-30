import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.{js,ts}'],
    // With TEST_DB_PARALLEL=1 every worker has its own database and the files run side by side.
    // The database user must then be allowed to create databases (smartstock_test_1, _2 …).
    fileParallelism: process.env.TEST_DB_PARALLEL === '1',
    maxWorkers: 4,
    testTimeout: 30000,
    hookTimeout: 120000
  }
});

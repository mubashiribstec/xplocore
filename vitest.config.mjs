import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.{js,ts}'],
    // The API suite owns one database, so test files run one at a time.
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 120000
  }
});

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['shared/**/*.test.ts', 'scripts/**/*.test.ts', 'worker/test/**/*.test.ts', 'evals/**/*.test.ts'],
    environment: 'node',
  },
});

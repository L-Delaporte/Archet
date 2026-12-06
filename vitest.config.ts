import {defineConfig} from 'vitest/config';

// Config séparée de vite.config.ts pour ne pas charger les plugins PWA/Tailwind pendant les tests.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
  },
});

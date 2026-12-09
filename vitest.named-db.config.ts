import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/firestore.named-db.equivalence.test.ts'],
    environment: 'node',
  },
});

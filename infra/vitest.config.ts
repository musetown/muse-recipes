import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The first synth in a process loads CDK's template validator and takes
    // several seconds, past vitest's 5 s default.
    testTimeout: 30_000,
  },
});

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The first synth in a process loads CDK's template validator and takes
    // tens of seconds on a shared runner, past vitest's 5 s default.
    testTimeout: 60_000,
  },
});

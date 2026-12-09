import { readFile } from 'node:fs/promises';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';
import { schemaAsset } from '../schema';

describe('public template schema', () => {
  it('emits the exact canonical schema under the site bucket route', async () => {
    const output = await build({
      configFile: false,
      logLevel: 'silent',
      plugins: [schemaAsset()],
      build: {
        write: false,
        rollupOptions: { input: new URL('../index.html', import.meta.url).pathname },
      },
    });
    if (!('output' in output)) throw new Error('Expected one build');
    const asset = output.output.find((item) => item.fileName === 'schema/template-1.0.json');
    expect(asset?.type).toBe('asset');
    if (asset?.type !== 'asset') throw new Error('Missing schema');
    expect(asset.source).toBe(
      await readFile(
        new URL('../../template-spec/schema/template-1.0.json', import.meta.url),
        'utf8',
      ),
    );
  });
});

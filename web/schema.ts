import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

/** Publish the canonical schema without maintaining a second copy. */
export function schemaAsset(): Plugin {
  const source = () =>
    readFileSync(new URL('../template-spec/schema/template-1.0.json', import.meta.url), 'utf8');
  return {
    name: 'template-schema',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'schema/template-1.0.json', source: source() });
    },
    configureServer(server) {
      server.middlewares.use('/schema/template-1.0.json', (_request, response) => {
        response.setHeader('Content-Type', 'application/schema+json');
        response.end(source());
      });
    },
  };
}

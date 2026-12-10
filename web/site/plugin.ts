import { sitemap } from './sitemap';
import type { Plugin } from 'vite';
import { loadCatalog, type Snapshot } from './catalog';
import { renderPage, routes } from './render';

/** Complete static HTML, with one shared, hashed stylesheet and small browser module. */
export function recipePages(): Plugin {
  let pending: Promise<Snapshot> | undefined;
  const snapshot = () => (pending ??= loadCatalog(process.env.MUSE_CATALOG_ORIGIN));
  return {
    name: 'recipe-pages',
    transformIndexHtml: {
      order: 'pre',
      async handler(html, context) {
        return context.path === '/index.html' || context.path === '/'
          ? renderPage('/', await snapshot())
          : html;
      },
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        void (async () => {
          const path =
            new URL(request.url ?? '/', 'http://localhost').pathname.replace(/\/$/, '') || '/';
          // Like production (S3, then the API's not-found page): a page request
          // for a path the site does not have is a 404 page, not Vite's SPA
          // fallback. Files and Vite's own modules still go to Vite.
          const unknownPage =
            ['GET', 'HEAD'].includes(request.method ?? 'GET') &&
            (request.headers.accept ?? '').includes('text/html') &&
            !/\.[a-z0-9]+$/i.test(path) &&
            !/^\/(@|src\/|node_modules\/)/.test(path) &&
            ![
              '/',
              '/browse',
              '/start',
              '/status',
              '/report',
              '/create',
              '/upload',
              '/account',
              '/submissions',
              '/review',
              '/admin',
              '/privacy',
              '/terms',
            ].includes(path) &&
            !path.startsWith('/s/');
          if (
            !unknownPage &&
            ![
              '/browse',
              '/start',
              '/status',
              '/report',
              '/create',
              '/upload',
              '/account',
              '/submissions',
              '/review',
              '/admin',
              '/privacy',
              '/terms',
            ].includes(path) &&
            !path.startsWith('/s/')
          )
            return next();
          try {
            const data = await snapshot();
            response.statusCode = routes(data).includes(path) ? 200 : 404;
            response.setHeader('Content-Type', 'text/html; charset=utf-8');
            response.end(await server.transformIndexHtml(path, renderPage(path, data)));
          } catch (error) {
            next(error);
          }
        })().catch(next);
      });
    },
    generateBundle: {
      order: 'post',
      async handler(_options, bundle) {
        const data = await snapshot();
        this.emitFile({
          type: 'asset',
          fileName: 'sitemap.xml',
          source: sitemap(data),
        });
        const home = bundle['index.html'];
        if (!home || home.type !== 'asset') throw new Error('Missing home page build.');
        const html = String(home.source);
        const assets = [
          ...html.matchAll(
            /<script\b[^>]*src="[^"]+"[^>]*><\/script>|<link\b[^>]*(?:rel="stylesheet"|rel="modulepreload")[^>]*>/g,
          ),
        ]
          .map((match) => match[0])
          .join('');
        if (!assets.includes('/static/')) throw new Error('Missing hashed page assets.');
        this.emitFile({
          type: 'asset',
          fileName: 'page-assets.json',
          source: JSON.stringify({ assets }),
        });
        for (const path of routes(data).filter((path) => path !== '/')) {
          this.emitFile({
            type: 'asset',
            fileName: `${path.slice(1)}/index.html`,
            source: renderPage(path, data, assets),
          });
        }
        this.emitFile({
          type: 'asset',
          fileName: '404.html',
          source: renderPage('/404', data, assets),
        });
      },
    },
  };
}

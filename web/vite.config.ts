import { defineConfig } from 'vite';
import { schemaAsset } from './schema';
import { recipePages } from './site/plugin';

export default defineConfig({
  plugins: [schemaAsset(), recipePages()],
  build: {
    rollupOptions: {
      input: { home: 'index.html', connect: 'connect.html', admin: 'admin-console.html' },
    },
    // Vite's default folder for hashed CSS and JS is `assets`, but CloudFront
    // sends /assets/* to the assets bucket (user content), so the site's own
    // files would never be found there. Must equal HASHED_DIR in deploy/plan.ts;
    // a test holds the two together.
    assetsDir: 'static',
  },
});

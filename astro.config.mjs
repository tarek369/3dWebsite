import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://www.3dxenon.com',
  output: 'static',
  trailingSlash: 'always',
  build: { format: 'directory', inlineStylesheets: 'always' },
  devToolbar: { enabled: false },
  vite: { build: { chunkSizeWarningLimit: 700 } },
});

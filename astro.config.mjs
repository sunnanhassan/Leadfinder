// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Alias react-dom/server to react-dom/server.edge for Cloudflare production builds only.
 * Applying it globally breaks the `astro dev` module runner.
 */
const cloudflareReactEdgeBuildPlugin = () => ({
  name: 'cloudflare-react-edge-build-alias',
  /** @param {any} _config @param {{ command: string }} env */
  config(_config, env) {
    if (env.command === 'build') {
      return { resolve: { alias: { 'react-dom/server': 'react-dom/server.edge' } } };
    }
    return {};
  },
});

// https://astro.build/config
export default defineConfig({
  site: process.env.PUBLIC_SITE_URL || 'http://localhost:4321',
  output: 'server',
  // No Astro sessions: false avoids the adapter's default SESSION KV binding.
  session: false,
  adapter: cloudflare({ imageService: 'passthrough' }),
  integrations: [react()],
  vite: {
    plugins: [tailwindcss(), cloudflareReactEdgeBuildPlugin()],
  },
});
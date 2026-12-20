// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import spektakelStudioPlugin from './scripts/studio-api-plugin.mjs';

export default defineConfig({
  site: 'https://www.spektakel.id',
  output: 'static',
  vite: {
    plugins: [tailwindcss(), spektakelStudioPlugin()],
  },
});

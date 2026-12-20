// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  site: 'https://www.spektakel.id',
  output: 'static',
  vite: {
    plugins: [tailwindcss()],
  },
});

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig({
  base: './',
  plugins: [react(), ...(process.env.VITEST ? [] : [cloudflare()])],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});

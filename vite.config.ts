import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import pkg from './package.json';

// base './' so the build works on GitHub Pages under /<repo>/ and anywhere else
export default defineConfig({
  plugins: [react()],
  base: './',
  // shown on the home page so a bug report says exactly which build it was
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __BUILD__: JSON.stringify((process.env.GITHUB_SHA ?? 'local').slice(0, 7)) },
  // libraries in their own files: they stay cached on phones across app updates
  build: { rollupOptions: { output: { manualChunks: { react: ['react', 'react-dom', 'react-router-dom'], supabase: ['@supabase/supabase-js'] } } } },
  // `npm test` runs tests/ only; `npm run bench` times the hot paths on a big night
  test: { include: process.env.BENCH ? ['bench/**/*.test.ts'] : ['tests/**/*.test.ts'] },
});

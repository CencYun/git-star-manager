import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  build: {
    target: 'chrome120',
    rollupOptions: {
      input: {
        manager: resolve(import.meta.dirname, 'manager.html'),
        popup: resolve(import.meta.dirname, 'popup.html'),
        editor: resolve(import.meta.dirname, 'editor.html'),
        ai: resolve(import.meta.dirname, 'ai.html'),
        'service-worker': resolve(
          import.meta.dirname,
          'src/entrypoints/background.ts',
        ),
      },
      output: {
        entryFileNames: (chunk) =>
          chunk.name === 'service-worker'
            ? 'service-worker.js'
            : 'assets/[name]-[hash].js',
      },
    },
  },
});

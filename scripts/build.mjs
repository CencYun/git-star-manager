import { build } from 'vite';

await build();
// Content scripts are classic scripts; keep their graph in one IIFE, not ESM chunks.
await build({
  configFile: false,
  publicDir: false,
  build: {
    target: 'chrome120',
    emptyOutDir: false,
    lib: {
      entry: 'src/entrypoints/content.ts',
      name: 'StarManagerContent',
      formats: ['iife'],
      fileName: () => 'content.js',
    },
  },
});

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/** Packs the text files once with the strongest setting; the server sends these copies (server/app.js). */
const packed = () => ({
  name: 'packed-files', apply: 'build',
  writeBundle(options, bundle) {
    for (const name of Object.keys(bundle).filter(n => /\.(js|css|svg)$/.test(n))) {
      const file = path.join(options.dir, name), text = fs.readFileSync(file);
      if (text.length < 1024) continue;
      fs.writeFileSync(`${file}.gz`, zlib.gzipSync(text, { level: 9 }));
      fs.writeFileSync(`${file}.br`, zlib.brotliCompressSync(text));
    }
  }
});

export default defineConfig({
  plugins: [react(), tailwindcss(), packed()],
  server: {
    port: 5173,
    host: true,
    strictPort: true,
    // The API runs on :3000 (npm start); the dev server forwards /api to it.
    proxy: { '/api': { target: 'http://localhost:3000', changeOrigin: true } }
  },
  build: {
    outDir: 'dist',
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) return 'react';
          if (id.includes('node_modules/qrcode')) return 'qrcode';
        }
      }
    }
  }
});

// Compilación de "vista previa del diseño": un único HTML autónomo en modo demostración
// (sin servidor, sin service worker), para mostrar el diseño sin desplegar nada.
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify('vista previa') },
  resolve: { alias: { 'virtual:pwa-register': '/src/lib/pwa-stub.ts' } },
  build: { outDir: 'dist-preview', assetsInlineLimit: 100_000_000, target: ['es2020', 'safari14'] },
  plugins: [react(), tailwindcss(), viteSingleFile()],
});

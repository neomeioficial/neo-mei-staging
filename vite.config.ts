import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const isStagingBuild =
    (process.env.VITE_APP_ENV ?? env.VITE_APP_ENV ?? '').trim().toLowerCase() === 'staging';

  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
      // Em builds exclusivos de staging (VITE_APP_ENV=staging), adiciona o cabeçalho HTTP
      // `X-Robots-Tag: noindex, nofollow` ao `dist/_headers` do Cloudflare Pages,
      // preservando `dist/_headers` intacto em builds de produção.
      {
        name: 'staging-noindex-http-header',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error || !isStagingBuild) {
            return;
          }
          const headersPath = path.resolve(__dirname, 'dist', '_headers');
          if (!fs.existsSync(headersPath)) {
            return;
          }
          const current = fs.readFileSync(headersPath, 'utf8');
          if (/X-Robots-Tag:/i.test(current)) {
            return;
          }
          const updated = current.replace(
            /^\/\*\r?\n/m,
            '/*\n  X-Robots-Tag: noindex, nofollow\n'
          );
          fs.writeFileSync(headersPath, updated, 'utf8');
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});

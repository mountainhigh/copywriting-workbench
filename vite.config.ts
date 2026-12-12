import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => ({
  base: './',
  publicDir: mode === 'desktop' ? false : 'public',
  plugins: [react(), {
    name: 'renderer-runtime-security-and-pwa',
    apply: 'build',
    transformIndexHtml() {
      const desktop = mode === 'desktop';
      if (desktop) return [{ tag: 'meta', injectTo: 'head-prepend', attrs: { 'http-equiv': 'Content-Security-Policy', content: "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; object-src 'none'" } }];
      return [
        { tag: 'meta', injectTo: 'head-prepend', attrs: { 'http-equiv': 'Content-Security-Policy', content: "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' https: http://localhost:* http://127.0.0.1:* http://[::1]:*; font-src 'self' data:; base-uri 'self'; form-action 'self'; object-src 'none'" } },
        { tag: 'link', attrs: { rel: 'manifest', href: './manifest.json' } },
        { tag: 'meta', attrs: { name: 'theme-color', content: '#1B365D' } },
        { tag: 'link', attrs: { rel: 'icon', type: 'image/png', href: './icons/icon-192.png' } },
        { tag: 'script', attrs: { src: './register-sw.js' } },
      ];
    }
  }],
  server: { host: '127.0.0.1', strictPort: true },
  build: { outDir: 'dist', target: 'chrome120' }
}));

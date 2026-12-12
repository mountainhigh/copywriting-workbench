import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { builtinModules } from 'node:module';
import { createPublicKey } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const external = id => id === 'electron' || id === 'mammoth' || id.startsWith('node:') || builtinModules.includes(id);

export async function buildDesktop(kind, publicKeyPath, { renderer = true } = {}) {
  const admin = kind === 'admin';
  const entry = admin ? 'admin' : 'electron';
  const output = admin ? 'dist-admin-electron' : 'dist-electron';
  const target = resolve(root, output);
  let publicKey;
  if (!admin) {
    if (!publicKeyPath) throw Error('请用 CW_LICENSE_PUBLIC_KEY 指定本次客户端构建使用的 Ed25519 公钥文件。');
    const pem = readFileSync(publicKeyPath, 'utf8');
    if (!/^-----BEGIN PUBLIC KEY-----\s+[A-Za-z0-9+/=\s]+-----END PUBLIC KEY-----\s*$/.test(pem)) throw Error('客户端构建只接受独立的 PUBLIC KEY PEM。');
    const key = createPublicKey(pem);
    if (key.asymmetricKeyType !== 'ed25519') throw Error('客户端构建需要 Ed25519 公钥。');
    publicKey = key.export({ type: 'spki', format: 'pem' });
  }
  for (const name of ['main', 'preload']) {
    await build({
      root,
      configFile: false,
      build: {
        outDir: target, emptyOutDir: name === 'main', target: 'node22',
        minify: false, reportCompressedSize: false,
        lib: { entry: resolve(root, entry, name + '.ts'), formats: ['cjs'], fileName: () => name + '.cjs' },
        rollupOptions: { external }
      }
    });
  }
  mkdirSync(target, { recursive: true });
  copyFileSync(resolve(root, 'assets/logo.png'), resolve(target, 'logo.png'));
  if (publicKey) writeFileSync(resolve(target, 'public.pem'), publicKey);
  if (!renderer) return;
  await build(admin ? {
    root: resolve(root, 'admin'),
    plugins: [react()],
    configFile: false,
    base: './',
    build: { outDir: resolve(root, 'dist-admin'), emptyOutDir: true, target: 'chrome120' }
  } : { root, mode: 'desktop', publicDir: false });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const kind = process.argv[2];
  if (!['client', 'admin'].includes(kind)) throw Error('请指定 client 或 admin。');
  await buildDesktop(kind, process.env.CW_LICENSE_PUBLIC_KEY);
}

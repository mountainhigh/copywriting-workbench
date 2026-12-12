import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import electron from 'electron';
import { resolve } from 'node:path';
import { buildDesktop } from './desktop-build.mjs';

const kind = process.argv[2];
if (!['client', 'admin'].includes(kind)) throw Error('请指定 client 或 admin。');
const admin = kind === 'admin';
const electronDir = admin ? 'dist-admin-electron' : 'dist-electron';
await buildDesktop(kind, process.env.CW_LICENSE_PUBLIC_KEY, { renderer: admin });
const server = admin ? undefined : await createServer({ mode: 'desktop', publicDir: false, server: { host: '127.0.0.1', port: 5173, strictPort: true } });
await server?.listen();
server?.printUrls();
const child = spawn(electron, [resolve(electronDir, 'main.cjs')], {
  stdio: 'inherit',
  env: { ...process.env, VITE_DEV_SERVER_URL: server?.resolvedUrls?.local[0] ?? '' }
});
child.on('error', async error => {
  await server?.close();
  console.error(error.message);
  process.exitCode = 1;
});
child.on('exit', async code => {
  await server?.close();
  process.exitCode = code ?? 1;
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill());

// Create disposable, unpacked Windows test builds without using any administrator secrets.
import { initKeys } from '../tools/license-admin/signing.mjs';
import { extractAll } from '@electron/asar';
import { cpSync, copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve, join, basename } from 'node:path';
import assert from 'node:assert/strict';

const issuer = resolve('.test-output/issuer12');
const pub = existsSync(join(issuer, 'public.pem')) ? join(issuer, 'public.pem') : initKeys(issuer);
function prepare(from, folder, expected) {
  const dest = resolve('.test-output', folder);
  const root = join(dest, 'resources', 'app');
  if (existsSync(dest)) throw Error('测试目录已存在，请使用独立的空白测试工作区 ' + folder);
  const asar = join(from, 'resources', 'app.asar');
  assert.ok(existsSync(asar), '请提供完整解压的 Windows 客户端目录');
  mkdirSync(dest, { recursive: true });
  cpSync(from, dest, { recursive: true, filter: (p) => basename(p) !== 'app.asar' });
  extractAll(asar, root);
  assert.equal(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version, expected);
  copyFileSync(pub, join(root, 'dist-electron', 'public.pem'));
}
prepare(resolve('release/client/win-unpacked'), 'win13', '1.3.0');
if (process.argv[2]) prepare(resolve(process.argv[2]), 'win11', '1.1.0');
console.log('仅使用 .test-output 目录的临时签发密钥。请勿分发验收程序。');

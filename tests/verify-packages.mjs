import assert from 'node:assert/strict';
import { createHash, createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { extractFile, listPackage } from '@electron/asar';
import JSZip from 'jszip';

const path = (kind) => join('release', kind, 'win-unpacked', 'resources', 'app.asar');
const client = path('client');
const admin = path('admin');
const clientFiles = listPackage(client).map((name) => name.replaceAll('\\', '/'));
const adminFiles = listPackage(admin).map((name) => name.replaceAll('\\', '/'));
const clientMain = extractFile(client, 'dist-electron/main.cjs').toString('utf8');
const adminMain = extractFile(admin, 'dist-admin-electron/main.cjs').toString('utf8');
const publicPem = extractFile(client, 'dist-electron/public.pem');
const packageEntry = (asar) => JSON.parse(extractFile(asar, 'package.json')).main;

assert.equal(packageEntry(client), 'dist-electron/main.cjs');
assert.equal(packageEntry(admin), 'dist-admin-electron/main.cjs');
assert.equal(createPublicKey(publicPem).asymmetricKeyType, 'ed25519');
assert.equal(
  clientFiles.some((name) =>
    /private\.pem|issued\.jsonl|license-admin|dist-admin|\/fixtures\//i.test(name),
  ),
  false,
);
assert.equal(
  adminFiles.some((name) => /private\.pem|issued\.jsonl|dist-electron|\/fixtures\//i.test(name)),
  false,
);
assert.equal(/generateKeyPairSync|BEGIN PRIVATE KEY|function issueLicense/.test(clientMain), false);
assert.equal(/BEGIN PRIVATE KEY/.test(adminMain), false);
assert.ok(
  ![...clientFiles, ...adminFiles].some((name) =>
    /(?:^|\/)(?:workbench-private\.json|license\.json|\.test-output|\.env(?:\..*)?|.*\.(?:sqlite|db|pfx|p12))$/i.test(
      name,
    ),
  ),
);
assert.doesNotMatch(
  clientMain,
  /recordGatewayUsage|gateway:recharge|apiKey=sk-|include_usage|estimatedCny/,
);
assert.match(clientMain, /hn\.algolia\.com/);
assert.match(clientMain, /api\.search\.brave\.com/);
assert.equal(clientFiles.filter((name) => name.endsWith('.pem')).length, 1);
if (process.env.CW_LICENSE_PUBLIC_KEY) {
  const source = createPublicKey(readFileSync(process.env.CW_LICENSE_PUBLIC_KEY)).export({
    type: 'spki',
    format: 'pem',
  });
  assert.equal(publicPem.toString('utf8'), source);
}
const clientHtml = extractFile(client, 'dist/index.html').toString('utf8');
assert.match(clientHtml, /Content-Security-Policy/);
const publicScripts = clientFiles.filter((name) => /^\/dist\/assets\/.*\.js$/.test(name));
assert.ok(publicScripts.length);
for (const javascript of publicScripts) {
  const entry = join(...javascript.slice(1).split('/'));
  assert.doesNotMatch(
    extractFile(client, entry).toString('utf8'),
    /\/chat\/completions|BEGIN PRIVATE KEY|余额|充值|estimatedCny/,
  );
}
const clientPreload = extractFile(client, 'dist-electron/preload.cjs').toString('utf8');
assert.equal(/apiKey:|process\.env|readFileSync|createPrivateKey/.test(clientPreload), false);
console.log(
  '两份 ASAR 文件清单、应用入口、客户端公钥与隔离验收通过。公钥指纹 ' +
    createHash('sha256').update(publicPem).digest('hex').slice(0, 16),
);
if (process.argv.includes('--zip')) {
  for (const [kind, name] of [
    ['client', 'CopywritingWorkbench'],
    ['admin', 'CopywritingWorkbenchAdmin'],
  ]) {
    const archive = await JSZip.loadAsync(
      readFileSync(
        join(
          'release',
          kind,
          name + '-' + JSON.parse(readFileSync('package.json')).version + '-x64.zip',
        ),
      ),
    );
    const member = archive.file(/(?:^|\/)resources\/app\.asar$/)[0];
    const executables = archive.file(new RegExp('(?:^|/)' + name + '\\.exe$'));
    assert.ok(member && executables.length === 1);
    const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
    assert.equal(digest(await member.async('nodebuffer')), digest(readFileSync(path(kind))));
    const binary = join('release', kind, 'win-unpacked', name + '.exe');
    assert.equal(digest(await executables[0].async('nodebuffer')), digest(readFileSync(binary)));
    const sensitive =
      /(?:^|\/)(?:private\.pem|issued\.jsonl|workbench-private\.json|license\.json|\.test-output|issuer|fixtures|\.env(?:\..*)?|[^/]+\.(?:sqlite|db|pfx|p12))(?:\/|$)/i;
    assert.deepEqual(
      Object.keys(archive.files).filter((file) => sensitive.test(file)),
      [],
    );
  }
  console.log('两份 Windows ZIP 中的可执行文件和 ASAR 内容已核对。');
}

// Read the shipped ZIP directly. No Mac or private key is required for these checks.
import assert from 'node:assert/strict';
import { createHash, createPublicKey } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractFile, listPackage } from '@electron/asar';
import JSZip from 'jszip';
import plist from 'plist';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const sha256 = data => createHash('sha256').update(data).digest('hex');
const sensitive = /(?:^|\/)(?:private\.pem|issued\.jsonl|workbench-private\.json|license\.json|\.test-output|issuer|fixtures|\.env(?:\..*)?|[^/]+\.(?:sqlite|db|key|p8|pfx|p12))(?:\/|$)/i;

async function verify(kind, arch, directory) {
  const client = kind === 'client';
  const name = client ? 'CopywritingWorkbench' : 'CopywritingWorkbenchAdmin';
  const file = name + '-' + version + '-macOS-' + arch + '.zip';
  const zip = await JSZip.loadAsync(readFileSync(join('release/macos', kind, file)));
  assert.deepEqual(Object.keys(zip.files).filter(f => sensitive.test(f)), []);
  const root = name + '.app/Contents/';
  const member = path => {
    const result = zip.file(root + path);
    assert.ok(result, '缺少 ' + path);
    return result;
  };
  const info = plist.parse(await member('Info.plist').async('string'));
  assert.equal(info.CFBundleIdentifier, 'cn.copywritingworkbench.' + kind);
  assert.equal(info.CFBundleShortVersionString, version);
  assert.equal(info.CFBundleExecutable, name);
  const exe = member('MacOS/' + name);
  assert.ok(exe.unixPermissions & 0o111);
  assert.equal((await exe.async('nodebuffer')).readUInt32LE(4), arch === 'arm64' ? 0x100000c : 0x1000007);
  const link = member('Frameworks/Electron Framework.framework/Versions/Current');
  assert.equal(link.unixPermissions & 0o170000, 0o120000);
  assert.equal(await link.async('string'), 'A');
  member('_CodeSignature/CodeResources');
  const data = await member('Resources/app.asar').async('nodebuffer');
  assert.equal(sha256(data.subarray(16, 16 + data.readUInt32LE(12))),
    info.ElectronAsarIntegrity['Resources/app.asar'].hash);
  const archive = join(directory, file + '.asar');
  writeFileSync(archive, data);
  const files = listPackage(archive).map(f => f.replaceAll('\\', '/'));
  assert.deepEqual(files.filter(f => sensitive.test(f)), []);
  const entry = JSON.parse(extractFile(archive, 'package.json')).main;
  assert.equal(entry, client ? 'dist-electron/main.cjs' : 'dist-admin-electron/main.cjs');
  assert.doesNotMatch(extractFile(archive, entry).toString(), /BEGIN PRIVATE KEY/);
  assert.equal(files.filter(f => f.endsWith('.pem')).length, client ? 1 : 0);
  if (client) {
    assert.ok(!files.some(f => /license-admin|dist-admin/.test(f)));
    assert.doesNotMatch(extractFile(archive, entry).toString(), /generateKeyPairSync|function issueLicense/);
    const pem = extractFile(archive, join('dist-electron', 'public.pem'));
    assert.equal(createPublicKey(pem).asymmetricKeyType, 'ed25519');
    if (process.env.CW_LICENSE_PUBLIC_KEY) {
      const expected = createPublicKey(readFileSync(process.env.CW_LICENSE_PUBLIC_KEY));
      assert.equal(pem.toString(), expected.export({ type: 'spki', format: 'pem' }));
    }
  }
  console.log(file, '架构、权限、框架链接、元数据、归档和密钥隔离通过');
  return sha256(data);
}

const directory = mkdtempSync(join(tmpdir(), 'cw-check-mac-'));
try {
  for (const kind of ['client', 'admin']) {
    const arm = await verify(kind, 'arm64', directory);
    assert.equal(await verify(kind, 'x64', directory), arm, kind + ' 的两个架构应包含相同应用逻辑');
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}

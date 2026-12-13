// Isolated native test. Never use the administrator's issuer or distribute this build.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { initKeys, issueLicense } from '../tools/license-admin/signing.mjs';
import { launch, evaluateCall, waitUntil } from './windows-driver.mjs';

if (process.platform !== 'darwin') throw Error('此测试需要 macOS。');
const temp = mkdtempSync(join(tmpdir(), 'cw-mac-native-'));
const issuer = join(temp, 'issuer');
const profile = join(temp, 'client');
const dir = process.arch === 'arm64' ? 'mac-arm64' : 'mac';
const binary = (kind, name) => {
  const bundle = resolve('.test-output/macos', kind, dir, name + '.app');
  if (process.env.CW_TEST_RCODESIGN) {
    execFileSync(process.env.CW_TEST_RCODESIGN, ['sign', '--timestamp-url', 'none', bundle], {
      stdio: 'inherit',
    });
  }
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=2', bundle], {
    stdio: 'inherit',
  });
  return join(bundle, 'Contents/MacOS', name);
};

let app;
try {
  execFileSync(process.execPath, ['scripts/package.mjs', 'mac'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      CW_MAC_TEST: '1',
      CW_MAC_ADHOC: '1',
      CW_MAC_ARCH: process.arch,
      CW_LICENSE_PUBLIC_KEY: initKeys(issuer),
    },
  });
  const client = binary('client', 'CopywritingWorkbench');
  const admin = binary('admin', 'CopywritingWorkbenchAdmin');
  app = await launch(client, profile);
  const call = (name, ...args) => app.eval(evaluateCall('electronAPI', name, ...args));
  await waitUntil(
    () => app.eval('window.electronAPI?.isMac && !!document.querySelector("#activation-code")'),
    'macOS 激活界面',
  );
  const device = await call('getDeviceCode');
  assert.match(device, /^[0-9a-f]{32}$/);
  assert.equal((await call('getLicenseStatus')).ok, false);
  assert.equal((await call('activate', issueLicense(issuer, device, '3').code)).ok, true);
  const original = await call('getSettings');
  const settings = await call('saveSettings', {
    ...original,
    globalShortcut: 'Option+Shift+J',
    minimizeToTray: false,
  });
  assert.equal(settings.globalShortcut, 'Alt+Shift+J');
  await app.quit();
  app = await launch(client, profile);
  await waitUntil(
    () => app.eval('window.electronAPI?.isMac && !!document.querySelector(".nav-rail")'),
    'macOS 重启',
  );
  assert.equal(await call('getDeviceCode'), device);
  assert.equal((await call('getLicenseStatus')).ok, true);
  assert.equal((await call('getSettings')).globalShortcut, 'Alt+Shift+J');
  await app.quit();
  app = await launch(admin, join(temp, 'admin'));
  await waitUntil(
    () => app.eval('!!window.adminAPI && !!document.querySelector("form")'),
    'macOS 发码工具',
  );
  const state = await app.eval(evaluateCall('adminAPI', 'status'));
  assert.deepEqual(state.records, []);
  assert.equal(state.publicKey, '');
  await app.quit();
  console.log('macOS ' + process.arch + ' 双应用原生签名校验、启动、离线授权、重启与快捷键设置通过');
  execFileSync(process.execPath, ['tests/v13-desktop.mjs', client, issuer], {
    stdio: 'inherit',
    timeout: 150_000,
  });
  execFileSync(process.execPath, ['tests/v12-desktop.mjs', client, issuer], {
    stdio: 'inherit',
    timeout: 210_000,
  });
} finally {
  app?.close();
  rmSync(temp, { recursive: true, force: true });
}

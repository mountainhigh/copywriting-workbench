import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { launch, evaluateCall, waitUntil } from './windows-driver.mjs';

const binaries = [
  ['client ZIP 内程序', 'release/client/win-unpacked/CopywritingWorkbench.exe', 'electronAPI'],
  ['client 便携程序', 'release/client/CopywritingWorkbench-1.3.0-x64-portable.exe', 'electronAPI'],
  ['admin 便携程序', 'release/admin/CopywritingWorkbenchAdmin-1.3.0-x64-portable.exe', 'adminAPI'],
];

for (const [name, file, bridge] of binaries) {
  const profile = mkdtempSync(join(tmpdir(), 'cw-app-launch-'));
  const start = performance.now();
  const app = await launch(resolve(file), profile);
  try {
    const isClient = bridge === 'electronAPI';
    const selector = isClient ? '#activation-code' : 'form';
    await waitUntil(
      () => app.eval(`Boolean(document.querySelector(${JSON.stringify(selector)}))`),
      name,
    );
    const elapsed = Math.round(performance.now() - start);
    if (isClient) {
      const status = await app.eval(evaluateCall(bridge, 'getLicenseStatus'));
      const device = await app.eval(evaluateCall(bridge, 'getDeviceCode'));
      assert.equal(status.ok, false);
      assert.match(device, /^[a-f0-9]{32}$/);
    } else {
      const status = await app.eval(evaluateCall(bridge, 'status'));
      assert.equal(status.directory, join(profile, 'issuer'));
      assert.deepEqual(status.records, []);
    }
    console.log(name + ' 启动通过，观察到首屏 ' + elapsed + ' ms。');
  } finally {
    app.close();
  }
}

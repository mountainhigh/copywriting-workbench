import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, test } from 'node:test';
import { createServer } from 'vite';
import { PRODUCT } from '../starter-core/license/verify.mjs';

const vite = await createServer({
  configFile: false, server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true }, appType: 'custom',
});
after(() => vite.close());
const { deviceFromOutput } = await vite.ssrLoadModule('/electron/device.ts');
const { normalizeShortcut, displayShortcut } = await vite.ssrLoadModule('/src/core/shortcut.ts');

test('Mac 读取 IOPlatformUUID，忽略序列号，保留 V1.1 设备哈希与 Windows 注册表规则', () => {
  const id = '3934B12D-2018-431A-A049-939DA987C721';
  const expected = createHash('sha256').update(PRODUCT + ':' + id.toLowerCase()).digest('hex').slice(0, 32);
  const ioreg = '"IOPlatformSerialNumber" = "IGNORE"\n    "IOPlatformUUID" = "' + id + '"';
  assert.equal(deviceFromOutput('darwin', ioreg, PRODUCT), expected);
  assert.equal(deviceFromOutput('darwin', ioreg.toLowerCase().replace('ioplatformuuid', 'IOPlatformUUID'), PRODUCT), expected);
  assert.equal(deviceFromOutput('win32', '    MachineGuid   REG_SZ   ' + id + '\r\n', PRODUCT), expected);
  assert.throws(() => deviceFromOutput('darwin', 'MachineGuid REG_SZ ' + id, PRODUCT));
  for (const bad of ['', 'malformed', '00000000-0000-0000-0000-000000000000', 'FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF'])
    assert.throws(() => deviceFromOutput('darwin', '"IOPlatformUUID" = "' + bad + '"', PRODUCT));
});

test('Mac 快捷键显示、原生别名与组合冲突，Windows 格式兼容', () => {
  assert.equal(displayShortcut('Alt+Shift+W', true), 'Option+Shift+W');
  assert.equal(displayShortcut('Alt+Shift+W', false), 'Alt+Shift+W');
  assert.equal(normalizeShortcut('Option+Shift+w', true), 'Alt+Shift+W');
  assert.equal(normalizeShortcut('Cmd + Opt + J', true), 'Command+Alt+J');
  assert.equal(normalizeShortcut('Control+Alt+Shift+J', false), 'Control+Alt+Shift+J');
  assert.equal(displayShortcut('CommandOrControl+J', true), 'Command+J');
  assert.throws(() => normalizeShortcut('Command+Shift+J', false));
  for (const value of ['Option+Alt+Z', 'Cmd+Super+R', 'Cmd+CommandOrControl+P', 'Cmd++Z', 'W', 'Z+Tab', 'Cmd+Shift'])
    assert.throws(() => normalizeShortcut(value, true));
});

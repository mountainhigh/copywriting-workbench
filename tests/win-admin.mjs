import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, unlinkSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { initKeys } from '../tools/license-admin/signing.mjs';
import { verifyLicense } from '../starter-core/license/verify.mjs';
import { launch, evaluateCall, setControl, waitUntil, verifyNativeSave } from './windows-driver.mjs';

const profile = mkdtempSync(join(tmpdir(), 'cw-admin-smoke-'));
const issuer = join(profile, 'issuer');
const publicKey = readFileSync(initKeys(issuer));
const expectedDevice = '0123456789abcdef0123456789abcdef';
let app;
try {
  app = await launch(resolve(process.argv[2] ?? 'release/admin/win-unpacked/CopywritingWorkbenchAdmin.exe'), profile);
  const api = (name, ...args) => app.eval(evaluateCall('adminAPI', name, ...args));
  await waitUntil(() => app.eval('Boolean(window.adminAPI && document.querySelector("form"))'), '管理员图形界面');
  assert.equal((await api('status')).directory, issuer);
  await app.eval(setControl('input[aria-label="设备码"]', expectedDevice));
  await app.eval(setControl('select[aria-label="授权期限"]', 'permanent'));
  await app.eval(setControl('input[placeholder="姓名、团队或订单编号"]', '验收测试'));
  await app.eval('document.querySelector("form button[type=submit]").click()');
  const activationCode = await waitUntil(() => app.eval('document.querySelector("textarea[aria-label=激活码]")?.value'), '图形化签发');
  assert.equal(verifyLicense(activationCode, expectedDevice, publicKey).ok, true);
  assert.equal((await api('status')).records.length, 1);
  await app.eval('Array.from(document.querySelectorAll("button")).find(e => e.textContent.trim() === "复制激活码").click()');
  assert.equal(await waitUntil(() => app.eval('document.body.textContent.includes("已复制")'), '复制反馈'), true);
  await app.eval(setControl('input[aria-label="查询授权记录"]', '不存在的客户'));
  assert.equal(await waitUntil(() => app.eval('document.body.textContent.includes("没有匹配的授权记录")'), '记录筛选'), true);
  await app.eval(setControl('input[aria-label="查询授权记录"]', '验收测试'));
  await waitUntil(() => app.eval('Boolean(document.querySelector("tbody tr"))'), '按备注查询');
  if (process.env.CW_VERIFY_DIALOGS === '1') {
    const csv = join(profile, 'test.csv');
    const ids = (await api('status')).records.map(record => record.id);
    assert.equal(await verifyNativeSave(app, evaluateCall('adminAPI', 'exportRecords', ids), csv), true);
    assert.match(readFileSync(csv, 'utf8'), /验收测试/);
    console.log('管理员 CSV 原生导出通过。');
  }
  await app.screenshot(resolve('.test-output/admin.png'));
  await app.eval(setControl('select[aria-label="授权期限"]', 'limited'));
  await waitUntil(() => app.eval('Boolean(document.querySelector("input[type=number]"))'), '限时授权天数');
  await app.eval(setControl('input[type=number]', '3'));
  await app.eval('document.querySelector("form button[type=submit]").click()');
  const timed = await waitUntil(async () => {
    const records = (await api('status')).records;
    return records.length === 2 ? records[0] : undefined;
  }, '指定天数签发');
  assert.equal(timed.expiresAt - timed.issuedAt, 3 * 86_400_000);
  assert.equal(verifyLicense(timed.code, expectedDevice, publicKey).ok, true);
  app.close();
  app = await launch(resolve(process.argv[2] ?? 'release/admin/win-unpacked/CopywritingWorkbenchAdmin.exe'), profile);
  await waitUntil(() => app.eval('Boolean(window.adminAPI)'), '管理员重启');
  assert.equal((await api('status')).records[0].device, expectedDevice);
  console.log('管理员 Windows 实机：永久和限时图形签发、复制、筛选、重启查记录通过。');
} finally {
  app?.close();
  unlinkSync(join(issuer, 'private.pem'));
}

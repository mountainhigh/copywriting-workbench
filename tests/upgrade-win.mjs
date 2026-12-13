// Run two unmodified application builds under a single isolated profile and a disposable issuer.
import { launch, evaluateCall, waitUntil } from './windows-driver.mjs';
import { mkdtempSync, cpSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { issueLicense } from '../tools/license-admin/signing.mjs';
import assert from 'node:assert/strict';

const profile = mkdtempSync(join(tmpdir(), 'cw-upgrade-'));
let app;
const open = async (version) => {
  app = await launch(resolve('.test-output/' + version + '/CopywritingWorkbench.exe'), profile);
  await waitUntil(
    () => app.eval('!!window.electronAPI && document.querySelector("#root").childElementCount>0'),
    '首次渲染',
  );
};
const call = (name, ...args) => app.eval(evaluateCall('electronAPI', name, ...args));
const read = () =>
  app.eval(`new Promise(resolve=>{
 const r=indexedDB.open('copywriting-workbench-v1');
 r.onsuccess=async()=>{
   const db=r.result,names=Array.from(db.objectStoreNames);
   const entries=await Promise.all(names.map(n=>new Promise(done=>{
    const q=db.transaction(n).objectStore(n).getAll();q.onsuccess=()=>done([n,q.result]);
   })));
   resolve({version:db.version,tables:Object.fromEntries(entries)});db.close();
 }
})`);
try {
  const prior = process.argv[2] ?? 'win11';
  await open(prior);
  const device = await call('getDeviceCode');
  const license = issueLicense(resolve('.test-output/issuer12'), device, '1', '迁移测试');
  assert.equal((await call('activate', license.code)).ok, true);
  await call('saveSettings', {
    apiBaseUrl: 'http://127.0.0.1:35554/v1',
    apiKey: 'sk-synthetic-upgrade-only',
    modelName: 'migration',
    globalShortcut: 'Control+Alt+Shift+Y',
    launchAtLogin: false,
    minimizeToTray: false,
  });
  const doc = { name: '旧档案.md', text: '我的职业是培训师' };
  await call('previewKnowledge', doc, 'PERSONAL');
  const kb = await call('saveKnowledge', doc, 'PERSONAL');
  const session = await call('createSession', {
    entityMode: 'PERSONAL',
    platformMode: 'MOMENTS',
    kbId: kb.id,
    purpose: 'public',
  });
  const records = {
    knowledgeBases: kb,
    sessions: session,
    messages: { id: 'oldmsg', sessionId: session.id, role: 'user', content: '旧消息', createdAt: 10 },
    draftAssets: {
      id: 'olddraft',
      title: '升级测试',
      entityType: 'PERSONAL',
      platform: 'MOMENTS',
      content: '旧内容',
      status: 'DRAFT',
      updatedAt: 10,
    },
    inspirations: { id: 'oldidea', text: '旧灵感', isConverted: false, createdAt: 10 },
  };
  await app.eval(`new Promise((resolve,reject)=>{
 const r=indexedDB.open('copywriting-workbench-v1');
 r.onsuccess=()=>{const records=${JSON.stringify(records)},db=r.result,tx=db.transaction(Object.keys(records),'readwrite');for(const [k,r] of Object.entries(records))tx.objectStore(k).put(r);tx.oncomplete=()=>{db.close();resolve(true)};tx.onabort=()=>reject(Error('v1 preseed'))}
 })`);
  const before = await read();
  assert.equal(before.version, prior === 'win11' ? 10 : 20);
  await app.quit();
  const original = join(profile, 'workbench-private.json');
  const previous = JSON.parse(readFileSync(original));
  previous.history[session.id] = Array.from({ length: 30 }, (_, i) => ({
    role: 'user',
    content: '旧消息' + i,
  }));
  previous.legacyField = { extra: 7 };
  const raw = JSON.stringify(previous, null, 2);
  writeFileSync(original, raw);
  cpSync(join(profile, 'IndexedDB'), join(profile, 'v11-backup'), { recursive: true });
  for (let run = 1; run <= 2; run++) {
    await open('win13');
    await waitUntil(() => app.eval('!!document.querySelector(".nav-rail")'), '授权自动恢复');
    const data = await read();
    const backups = readdirSync(profile).filter((x) => x.startsWith('backup-v3-'));
    assert.equal(backups.length, 1);
    assert.ok(readFileSync(join(profile, backups[0], 'workbench-private.json'), 'utf8') === raw);
    assert.equal(data.version, 30);
    assert.equal(Object.keys(data.tables).length, 19);
    for (const [table, entries] of Object.entries(before.tables))
      assert.deepEqual(
        data.tables[table],
        entries.map((row) => ({
          ...row,
          workspaceId: 'local-personal',
          ...(table === 'draftAssets' ? { workId: row.id, revisionNo: 1 } : {}),
        })),
      );
    const settings = await call('getSettings');
    assert.equal(settings.hasKey, true);
    assert.equal(settings.modelName, 'migration');
    assert.equal((await call('getLicenseStatus')).license.id, license.id);
    assert.equal(await call('getDeviceCode'), device);
    console.log('Windows 旧版 → V1.3 第' + run + '次启动，原字段逐条相同、19 表可用、设置与授权一致。');
    await app.quit();
  }
} finally {
  app?.close();
}

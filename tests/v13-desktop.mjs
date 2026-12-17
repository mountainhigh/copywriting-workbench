import { switchToFullLayout } from './windows-driver.mjs';
// Only use a disposable issuer and a clean Windows profile.
import { launch, waitUntil, setControl, clickText, evaluateCall, verifyNativeSave } from './windows-driver.mjs';
import { mkdtempSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { issueLicense } from '../tools/license-admin/signing.mjs';
import { randomUUID } from 'node:crypto';

const profile = mkdtempSync(join(tmpdir(), 'cw-project-e2e-'));
const binary = resolve(process.argv[2] ?? '.test-output/win13/CopywritingWorkbench.exe');
const issuer = resolve(process.argv[3] ?? '.test-output/issuer12');
let app;
const start = async () => {
  app = await launch(binary, profile);
};
const check = (s, label = s) => waitUntil(() => app.eval(s), label, 16000);
const el = (selector) => check('!!document.querySelector(' + JSON.stringify(selector) + ')', selector);
const click = (name, within) => check(clickText(name, within), name);
const set = (sel, v) => check(setControl(sel, v), sel);
const call = (name, ...args) => app.eval(evaluateCall('electronAPI', name, ...args));
const write = (action, data = {}) => call('writing', { action, requestId: randomUUID(), ...data });
const select = '.project-picker select';
try {
  await start();
  await el('#activation-code');
  const newProject = { action: 'create', opId: randomUUID(), name: '设备维护笔记' };
  await assert.rejects(call('projects', newProject));
  await assert.rejects(call('directory', { action: 'pick' }));
  await assert.rejects(write('define', { previousId: '', definition: {} }));
  await assert.rejects(call('exportFile', 'fake', '{}', 'json'));
  const code = issueLicense(issuer, await call('getDeviceCode'), '1', '离线验收').code;
  await set('#activation-code', code);
  await app.eval('document.querySelector("#activation-code").closest("form").requestSubmit()');
  await switchToFullLayout(app);
  await el(select);
  assert.equal(await app.eval('document.querySelector(".advanced-nav-toggle").getAttribute("aria-expanded")'), 'false');
  const doc = { name: '公开资料.md', text: '合成项目甲专属文字TRAP_LOCAL_9009' };
  await call('previewKnowledge', doc, 'PERSONAL');
  await assert.rejects(call('saveKnowledge', doc, 'PERSONAL'));
  await call('previewKnowledge', doc, 'PERSONAL');
  const kb = await call('saveKnowledge', { ...doc, confirmFullText: true }, 'PERSONAL');
  const session = await call('createSession', {
    entityMode: 'PERSONAL',
    platformMode: 'VIDEO',
    kbId: kb.id,
    purpose: 'public',
  });
  await set('#quick-idea', '合成灵感甲');
  await app.eval('document.getElementById("quick-idea").form.requestSubmit()');
  await check('document.body.innerText.includes("灵感已保存到本机")');
  await click('三端文案工作台', 'nav');
  await click('暂不填 Key，先进入本地演示体验模式');
  await check('document.body.innerText.includes("合成灵感甲")');
  await set(select, 'create');
  await set('.project-form input', newProject.name);
  await click('创建并切换', '.project-form');
  await check(
    "localStorage.getItem('cw-personal-project')?.length===36 && !!document.querySelector('.nav-rail')",
  );
  const id = await app.eval("localStorage.getItem('cw-personal-project')");
  assert.equal((await call('projects', { action: 'list' })).length, 3);
  await assert.rejects(call('projects', newProject));
  await assert.rejects(call('setWorkspace', 'ENTERPRISE', id));
  await assert.rejects(call('removeSession', session.id));
  await assert.rejects(call('removeKnowledge', kb.id));
  await assert.rejects(
    call('createSession', {
      entityMode: 'PERSONAL',
      platformMode: 'VIDEO',
      kbId: kb.id,
      purpose: 'public',
    }),
  );
  await click('三端文案工作台', 'nav');
  await el('.composer');
  assert.equal(await app.eval('document.body.innerText.includes("合成灵感甲")'), false);
  await set(select, 'rename');
  await set('.project-form input', '工程复盘');
  await click('保存名称', '.project-form');
  await check("document.querySelector('.project-picker')?.title==='工程复盘'");
  await app.eval('document.querySelector(".advanced-nav-toggle").click()');
  await click('项目资料', 'nav');
  await el('.project-page');
  await app.screenshot(resolve('.test-output/project13.png'));
  await click('项目创作', 'nav');
  await el('[aria-label=作品正文]');
  await set('[aria-label=作品正文]', '第一次巡检，我们先检查了控制柜。');
  await click('保存草稿');
  const draft = await waitUntil(async () => (await write('load')).draftAssets[0], '保存手写稿');
  assert.equal(draft.workspaceId, id);
  assert.equal(draft.content, '第一次巡检，我们先检查了控制柜。');
  const ref = { id: draft.id, revision: draft.revision };
  await assert.rejects(write('finalize', ref));
  await app.screenshot(resolve('.test-output/writing13.png'));
  await app.quit();
  await start();
  await el(select);
  await check("document.querySelector('.project-picker')?.title==='工程复盘'");
  assert.equal((await write('load')).draftAssets[0].content, draft.content);
  assert.deepEqual((await write('check', ref)).errors, []);
  const stop = app.autoReview();
  await write('attest', { ...ref, checkId: '人工审稿' });
  const requestId = randomUUID();
  const first = await write('finalize', { ...ref, requestId });
  assert.equal((await write('finalize', { ...ref, requestId })).id, first.id);
  await assert.rejects(write('finalize', ref));
  const final = (await write('load')).draftAssets[0];
  assert.equal(final.editorialState, 'FINAL');
  assert.equal(final.status, 'DRAFT');
  const revised = await write('save', {
    state: draft.workingState,
    id: '',
    parentId: final.id,
    expectedRevision: final.revision,
  });
  await assert.rejects(write('finalize', { id: revised.id, revision: 1 }));
  await write('publish', {
    id: final.id,
    revision: final.revision,
    date: '',
    url: '',
    media: '',
    duration: null,
    exact: true,
  });
  assert.equal((await write('load')).publicationFacts.length, 1);
  stop();
  await assert.rejects(call('backup', 'other'));
  await assert.rejects(call('exportFile', 'fake', '{}', 'json'));
  if (process.env.CW_VERIFY_DIALOGS === '1') {
    const folder = mkdtempSync(join(tmpdir(), 'cw-native-export-'));
    for (const range of ['project', 'all']) {
      const file = join(folder, range + '.json');
      assert.equal(await verifyNativeSave(app, evaluateCall('electronAPI', 'backup', range), file, true), true);
      const raw = readFileSync(file, 'utf8');
      const snapshot = JSON.parse(raw);
      assert.ok(snapshot.draftAssets.some((row) => row.content === draft.content));
      assert.equal(raw.includes('合成灵感甲'), range === 'all');
      assert.equal(snapshot.workspaces.length, range === 'all' ? 3 : 1);
      assert.equal(raw.includes(code), false);
      assert.doesNotMatch(raw, /encryptedKey|directoryBindings|private\.pem/);
    }
    console.log('当前项目与全部资料 JSON 原生导出、回读及范围检查通过');
  }
  await set(select, 'local-personal');
  await check(
    "localStorage.getItem('cw-personal-project')==='local-personal'&&!!document.querySelector('.nav-rail')",
  );
  assert.equal((await write('load')).draftAssets.length, 0);
  await assert.rejects(write('check', { id: revised.id, revision: 1 }));
  await click('企业官号', '.mode-control');
  await check("localStorage.getItem('cw-mode')==='ENTERPRISE'&&!!document.querySelector('.nav-rail')");
  await assert.rejects(write('load'));
  assert.equal(await app.eval('!!document.querySelector(".project-picker")'), false);
  console.log('V1.3 桌面多项目、跨项目拒绝、草稿恢复、人工审批、同文修订隔离、发布与企业切换通过');
} catch (e) {
  console.log((await app?.eval('document.body.innerText').catch(() => ''))?.slice(-360));
  await app?.screenshot(resolve('.test-output/failure13.png')).catch(() => {});
  throw e;
} finally {
  app?.close();
}

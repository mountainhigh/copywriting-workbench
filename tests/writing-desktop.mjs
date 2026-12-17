import { switchToFullLayout } from './windows-driver.mjs';
// Disposable V1.3 integration profile. Model fixture uses an isolated loopback server.
import { launch, waitUntil, evaluateCall, setControl } from './windows-driver.mjs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createServer as viteServer } from 'vite';
import { issueLicense } from '../tools/license-admin/signing.mjs';
const vite = await viteServer({
  configFile: false,
  appType: 'custom',
  server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const { emptyWriting, emptyDefinition, basicTemplate } =
  await vite.ssrLoadModule('/src/core/writing.ts');
await vite.close();
const profile = mkdtempSync(join(tmpdir(), 'cw-writing-test-'));
const binary = resolve(process.argv[2] ?? '.test-output/win13/CopywritingWorkbench.exe');
const issuer = resolve(process.argv[3] ?? '.test-output/issuer12');
let next;
const sent = [];
const server = createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  const { messages } = JSON.parse(body);
  sent.push(messages);
  const value = typeof next === 'function' ? next(JSON.parse(messages[1].content)) : next;
  const content = typeof value === 'string' ? value : JSON.stringify(value);
  res.writeHead(200, { 'Content-type': 'text/event-stream' });
  res.end('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\ndata: [DONE]\n\n');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
let app;
const call = (n, ...args) => app.eval(evaluateCall('electronAPI', n, ...args));
const act = (action, args = {}) => call('writing', { requestId: randomUUID(), action, ...args });
const wait = (selector) =>
  waitUntil(() => app.eval('!!document.querySelector(' + JSON.stringify(selector) + ')'), selector);
try {
  app = await launch(binary, profile);
  await wait('#activation-code');
  const code = issueLicense(issuer, await call('getDeviceCode'), '1', '测试').code;
  await app.eval(setControl('#activation-code', code));
  await app.eval('document.querySelector("#activation-code").form.requestSubmit()');
  await switchToFullLayout(app);
  await wait('.project-picker');
  await call('saveSettings', {
    apiBaseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
    modelName: 'fixture',
    apiKey: 'sk-synthetic-workflow',
    minimizeToTray: false,
    globalShortcut: 'Control+Alt+Shift+Q',
    launchAtLogin: false,
  });
  const ws = (await act('load')).workspaceId;
  const m = {
    id: randomUUID(),
    workspaceId: ws,
    entityMode: 'PERSONAL',
    kind: 'PROFILE',
    text: '合成资料段落\nLOCAL_ONLY_8388',
    revision: 1,
    sourceState: 'CURRENT',
    sourceHash: 'synthetic',
    restricted: false,
  };
  const seed = async (table, row) =>
    app.eval(
      "new Promise((ok,fail)=>{const req=indexedDB.open('copywriting-workbench-v1');req.onsuccess=()=>{const db=req.result,tx=db.transaction('" +
        table +
        "','readwrite');tx.objectStore('" +
        table +
        "').add(" +
        JSON.stringify(row) +
        ");tx.oncomplete=()=>{db.close();ok(true)};tx.onabort=()=>fail(Error('fixture failed'))}})",
    );
  await seed('projectMaterials', m);
  const extract = { id: m.id, revision: 1, excerpt: '合成资料段落', requestId: randomUUID() };
  await Promise.all([app.reviewOnce('cancel'), assert.rejects(act('extract', extract))]);
  assert.equal(sent.length, 0);
  await assert.rejects(act('extract', extract));
  next = { candidates: [{ name: '身份', message: '合成资料段落', refId: m.id }], missing: [] };
  const [preview, extracted] = await Promise.all([
    app.reviewOnce(),
    act('extract', { ...extract, requestId: randomUUID() }),
  ]);
  assert.deepEqual(preview.payload, sent[0]);
  assert.deepEqual(extracted, next);
  const stop = app.autoReview();
  const template = {
    ...basicTemplate(),
    checks: ['manualReview', 'independentReview'],
    output: ['body', 'summary'],
  };
  const def = await act('define', {
    definition: { ...emptyDefinition(), kind: 'TEMPLATE', name: '短稿', template },
    previousId: '',
  });
  await act('define', {
    definition: {
      ...emptyDefinition(),
      kind: 'PROFILE',
      name: '定位',
      message: '只允许策划的专用定位_7388',
      stages: ['PLAN'],
    },
    previousId: '',
  });
  const load = async (id) => (await act('load')).draftAssets.find((x) => x.id === id);
  const save = (state, draft) =>
    act('save', { id: draft?.id ?? '', expectedRevision: draft?.revision ?? 0, parentId: '', state });
  const model = (task, draft, args = {}) =>
    act('model', { id: draft.id, revision: draft.revision, task, range: null, hint: '', ...args });
  const first = await load((await save({ ...emptyWriting(), brief: '写经验', templateId: def.id })).id);
  next = {
    openings: [{ text: '一个问题', mechanism: '问题', bridge: '转入经验', risk: '待核', scores: [] }],
  };
  const openings = await model('openingCompare', first);
  assert.match(JSON.stringify(sent.at(-1)), /7388/);
  await save({ ...first.workingState, ...openings, chosen: 0 }, first);
  const before = sent.length;
  await assert.rejects(model('projectCompose', await load(first.id)), /用途|衍生/);
  assert.equal(sent.length, before, 'PLAN-only 衍生开篇不得直入正文');
  let draft = await load(
    (
      await save({
        ...emptyWriting(),
        templateId: def.id,
        brief: '手定开篇',
        series: '测试',
        workNo: '001',
      })
    ).id,
  );
  await assert.rejects(save(draft.workingState), /编号/);
  next = 'invalid';
  await assert.rejects(model('projectCompose', draft), /JSON/);
  assert.equal((await load(draft.id)).content, '');
  next = { title: '开篇实验', body: '先说明任务，再整理材料。', claims: [], missingFacts: [] };
  const article = await model('projectCompose', draft);
  assert.doesNotMatch(JSON.stringify(sent.at(-1)), /7388/);
  await save({ ...draft.workingState, title: article.title, body: article.body }, draft);
  draft = await load(draft.id);
  next = ({ selectionDigest }) => ({ replacement: '第一步', selectionDigest });
  assert.equal((await model('rewrite', draft, { range: [0, 5], hint: '改写' })).replacement, '第一步');
  next = { summary: '项目说明' };
  const attachments = await model('publishKit', draft);
  await save({ ...draft.workingState, attachments }, draft);
  draft = await load(draft.id);
  const ref = { id: draft.id, revision: draft.revision };
  assert.ok((await act('check', ref)).errors.some((x) => x.includes('独立审稿')));
  next = { issues: [], unverified: [] };
  await model('projectReview', draft);
  await act('attest', { ...ref, checkId: '人工审稿' });
  assert.deepEqual((await act('check', ref)).errors, []);
  await save({ ...draft.workingState, body: draft.content + '。' }, draft);
  draft = await load(draft.id);
  await assert.rejects(act('finalize', { id: draft.id, revision: draft.revision }));
  await model('projectReview', draft);
  await act('attest', { id: draft.id, revision: draft.revision, checkId: '人工审稿' });
  await act('finalize', { id: draft.id, revision: draft.revision });
  assert.equal((await load(draft.id)).editorialState, 'FINAL');
  assert.doesNotMatch(JSON.stringify(sent), /LOCAL_ONLY_8388|sk-synthetic/);
  stop();
  console.log(
    'V1.3 Windows 项目写作本地模型回归通过，六类任务、范围继承、拒绝重放、独立审核与重新定稿。',
  );
} finally {
  app?.close();
  server.close();
}

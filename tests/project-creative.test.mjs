import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  appType: 'custom',
  server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());
const { enterScope, currentScope, assertCurrent } = await vite.ssrLoadModule('/src/core/project.ts');
const { baseRow, belongs, canSchedule, replaceableTopics, beginWriting } =
  await vite.ssrLoadModule('/src/core/creative.ts');
const { assemble, publicGuard, strategies, checkedKb } =
  await vite.ssrLoadModule('/electron/context.ts');
const { writingDigest } = await vite.ssrLoadModule('/electron/writingPolicy.ts');
const { runSearch, TEST_SEARCH } = await vite.ssrLoadModule('/electron/search.ts');
const A = { entityMode: 'PERSONAL', workspaceId: 'project-A', epoch: 'boot-1' };
const B = { ...A, workspaceId: 'project-B', epoch: 'boot-2' };
const A2 = { ...A, epoch: 'boot-3' };
const imported = (index) => ({
  id: 'topic-' + index,
  kind: 'IMPORTED',
  entityMode: A.entityMode,
  workspaceId: A.workspaceId,
  materialId: 'material-' + index,
  title: '本地标题 ' + index,
  angle: '本地角度',
  sourceIds: [],
  externalNo: String(index).padStart(3, '0'),
  status: 'NEW',
});
const reader = (store) =>
  Object.assign(
    async (key, ids) => {
      const rows = store[key] ?? [];
      return ids ? ids.map((id) => rows.find((row) => row.id === id)) : rows;
    },
    { hasProjects: true },
  );

test('I05 两轮生成只归档上一批同项目未引用、未编辑的 AI 候选，保护 100 条导入题', () => {
  enterScope(A);
  const reference = new Set(['linked']);
  const sample = {
    ...baseRow('PERSONAL'),
    createdAt: 3,
    status: 'NEW',
    kind: 'AI',
    generationBatchId: 'batch-a',
  };
  const rows = [
    ...Array.from({ length: 100 }, (_, i) => imported(i)),
    ...[
      { kind: 'MANUAL' },
      { kind: 'LEGACY' },
      { kind: undefined },
      { workspaceId: B.workspaceId },
      { status: 'SAVED' },
      { draftAssetId: 'd' },
      { sessionId: 's' },
      { edited: true },
      { generationBatchId: 'previous', createdAt: 1 },
    ].map((patch, i) => ({ ...sample, id: 'keep-' + i, ...patch })),
    { ...sample, id: 'linked' },
    { ...sample, id: 'replace' },
  ];
  assert.deepEqual(
    replaceableTopics(rows, reference, A).map((t) => t.id),
    ['replace'],
  );
  const more = [...rows, { ...sample, id: 'replace2', createdAt: 4, generationBatchId: 'batch-b' }];
  assert.deepEqual(
    replaceableTopics(more, reference, A).map((t) => t.id),
    ['replace2'],
  );
  assert.equal(more.filter((t) => t.kind === 'IMPORTED' && canSchedule(t)).length, 100);
  assert.equal(canSchedule({ ...imported(1), status: 'ARCHIVED' }), false);
  assert.equal(canSchedule({ ...sample, status: 'SAVED' }), true);
  assert.equal(canSchedule(sample), false);
  assert.equal(canSchedule({ ...sample, status: 'SAVED', kind: 'MANUAL' }), true);
});

test('I05 / S05 未收藏的导入题可手工排期，计划及选题仅传 ID 进入项目创作', () => {
  enterScope(A);
  const t = imported(1);
  const calls = [];
  const ctx = {
    enabled: true,
    busy: false,
    mode: A.entityMode,
    rows: { topicItems: [t] },
    start: () => assert.fail('禁止转入自由创作'),
    onProjectWrite: (...args) => calls.push(args),
  };
  beginWriting(ctx, t);
  beginWriting(ctx, { ...baseRow('PERSONAL'), id: 'entry', topicId: t.id, planId: 'week' });
  beginWriting(ctx, {
    ...baseRow('PERSONAL'),
    id: 'indirect',
    planId: 'week',
    parentMaterialIds: [t.materialId],
  });
  assert.deepEqual(calls, [
    [t.id, undefined],
    [t.id, 'entry'],
    ['', 'indirect'],
  ]);
});

test('S01 / S02 跨项目资源和 A→B→A 迟到回调均拒绝，搜索响应不得写入新项目', async (t) => {
  enterScope(A);
  const old = baseRow('PERSONAL');
  const get = reader({ writingStrategies: [{ ...old, isEnabled: true, rules: [], avoid: [] }] });
  enterScope(B);
  assert.equal(belongs(old, A.entityMode), false);
  await assert.rejects(strategies(get, A.entityMode, [old.id]));
  assert.throws(() =>
    checkedKb(
      { id: { ...old, entityType: A.entityMode, reviewed: true } },
      A.entityMode,
      'id',
      old.updatedAt,
    ),
  );
  enterScope(A2);
  assert.throws(() => assertCurrent(A));
  await assert.rejects(
    assemble(
      { scope: A, mode: A.entityMode, task: 'contentAnalyze', input: { inputText: '旧项目响应' } },
      get,
      {},
    ),
  );
  const query = { ...TEST_SEARCH, refresh: false };
  const signal = new AbortController().signal;
  const mock = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ hits: [{ title: '测试', url: 'https://example.org/a' }] }),
  );
  const run = (version) => runSearch(query, A.entityMode, '', signal, undefined, version);
  await run(1);
  await run(1);
  await run(2);
  assert.equal(mock.mock.callCount(), 2);
  enterScope({ ...A, epoch: 'boot-4' });
  await run(2);
  assert.equal(mock.mock.callCount(), 3);
  mock.mock.mockImplementation(async () => {
    enterScope(B);
    return Response.json({ hits: [] });
  });
  await assert.rejects(run(3), /项目已切换/);
});

test('S04 / S05 仅发送 PLAN 授权摘录，跨项目、错绑、失效和重新修订一律拒绝', async () => {
  enterScope(A);
  const t = imported(7),
    m = {
      ...baseRow('PERSONAL'),
      kind: 'TOPIC',
      targetId: t.id,
      id: t.materialId,
      text: '公开策划片段\n不外发的原文',
      sourceState: 'CURRENT',
      restricted: false,
    };
  const req = {
    scope: currentScope(),
    mode: 'PERSONAL',
    task: 'planGenerate',
    input: {
      topicIds: [t.id],
      frequency: 1,
      availableSlots: [1],
      startDate: '2026-12-30',
      platformMode: 'MOMENTS',
      goal: '专业影响力',
    },
  };
  const grant = { uses: ['PLAN'], digest: writingDigest(m), excerpt: '公开策划片段', at: 11 };
  const request = (record, approval = grant, topic = t) =>
    assemble(
      req,
      reader({ topicItems: [topic], projectMaterials: [record] }),
      {},
      { [m.id]: approval },
    );
  const data = await request(m);
  assert.equal(data.topics[0].title, grant.excerpt);
  assert.equal(data.topics[0].angle, '');
  assert.doesNotMatch(JSON.stringify(data), /不外发|本地标题|本地角度/);
  for (const changes of [
    { sourceState: 'CHANGED' },
    { sourceState: 'MISSING' },
    { sourceState: 'DETACHED' },
    { workspaceId: B.workspaceId },
    { restricted: true },
    { targetId: 'forged' },
    { kind: 'OPERATIONS' },
  ]) {
    const invalid = { ...m, ...changes };
    await assert.rejects(request(invalid, { ...grant, digest: writingDigest(invalid) }));
  }
  await assert.rejects(request({ ...m, revision: 2 }));
  await assert.rejects(request(m, { ...grant, uses: ['WRITE'] }));
  await assert.rejects(request(m, { ...grant, excerpt: '不存在的片段' }));
  await assert.rejects(request(m, grant, { ...t, status: 'ARCHIVED' }));
  await assert.rejects(request(m, grant, { ...t, workspaceId: B.workspaceId }));
  const get = reader({
    projectMaterials: [m],
    planEntries: [
      { id: 'indirect', workspaceId: A.workspaceId, parentMaterialIds: [m.id], title: '衍生建议内容' },
    ],
  });
  await assert.rejects(publicGuard(get, {}, '公开策划片段'));
  await assert.rejects(publicGuard(get, {}, '衍生建议内容'));
  await publicGuard(get, {}, '公开策划片段', [m.id]);
  const excerpts = { [m.id]: grant.excerpt };
  const scheduled = reader({
    projectMaterials: [m],
    planEntries: [{ workspaceId: A.workspaceId, parentMaterialIds: [m.id], title: grant.excerpt }],
  });
  await publicGuard(scheduled, {}, grant.excerpt, [m.id], excerpts);
  await assert.rejects(publicGuard(scheduled, {}, '不外发的原文', [m.id], excerpts));
  for (const value of ['C:/test/copy.txt', '/Users/test/notes.md', 'sk-' + 'A'.repeat(24)])
    await assert.rejects(publicGuard(get, {}, value));
  enterScope(B);
  await assert.rejects(publicGuard(get, {}, '公开策划片段', [m.id]));
});

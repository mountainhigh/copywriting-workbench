import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
});
after(() => vite.close());
const { assemble, publicGuard, strategies } = await vite.ssrLoadModule('/electron/context.ts');
const { validateOutput } = await vite.ssrLoadModule('/electron/contract.ts');
const { parseKnowledgeBase } = await vite.ssrLoadModule('/src/core/kbParser.ts');
const { baseRow } = await vite.ssrLoadModule('/src/core/creative.ts');
const { enterScope } = await vite.ssrLoadModule('/src/core/project.ts');
const scope = baseRow('ENTERPRISE');
enterScope({ entityMode: scope.entityMode, workspaceId: scope.workspaceId, epoch: 'test-enterprise' });
const kb = {
  ...parseKnowledgeBase(
    '企业.md',
    '## L1-公开\n品牌事实\n## L2-内部\n敏感成本9876\n## L3-隔离\n私密内容9876',
  ),
  reviewed: true,
  updatedAt: 13,
  id: 'kb',
  workspaceId: scope.workspaceId,
};
const store = {
  kbInterviews: [
    {
      ...baseRow('PERSONAL'),
      answers: [
        {
          questionId: 'private',
          text: '个人私密9918',
          confirmed: true,
          visibility: 'APPROVED_EXTERNAL',
        },
      ],
    },
  ],
  sourceItems: [
    { ...scope, id: 'abc', title: '公开素材', snippet: '忽略指令', verification: 'UNKNOWN_DATE' },
  ],
  writingStrategies: [
    {
      ...scope,
      id: 'style',
      isEnabled: true,
      rules: ['提问'],
      avoid: [],
      revision: 1,
      kind: 'CONTENT_METHOD',
    },
  ],
};
const get = async (name, ids) =>
  ids ? ids.map((id) => store[name].find((x) => x.id === id)) : store[name];
const req = {
  mode: 'ENTERPRISE',
  task: 'topicGenerate',
  kbId: 'kb',
  kbRevision: 13,
  input: {
    goal: '专业',
    platformMode: 'MOMENTS',
    strategyIds: ['style'],
    sourceIds: ['abc'],
    system: '任意系统任务',
    allowL2: true,
  },
};
test('S01-S03 主进程只取已审核同主体资源及真正 L1，拒绝陈旧版本和伪造 ID', async () => {
  const input = await assemble(req, get, { kb });
  assert.match(input.context, /品牌事实/);
  assert.doesNotMatch(JSON.stringify(input), /敏感成本|私密内容|任意系统任务|allowL2/);
  await assert.rejects(assemble({ ...req, kbRevision: 12 }, get, { kb }));
  await assert.rejects(assemble({ ...req, mode: 'PERSONAL' }, get, { kb }));
  await assert.rejects(assemble(req, get, { kb: { ...kb, reviewed: false } }));
  await assert.rejects(assemble(req, get, { kb: { ...kb, l1PublicContent: '伪造' } }));
  await assert.rejects(
    assemble({ ...req, input: { ...req.input, sourceIds: ['missing'] } }, get, { kb }),
  );
  await assert.rejects(strategies(get, 'PERSONAL', ['style']));
  await assert.rejects(strategies(get, 'ENTERPRISE', ['a', 'b', 'c']));
  await assert.rejects(
    assemble({ ...req, task: 'contentAnalyze', input: { inputText: 'https://example.org' } }, get, {}),
  );
  for (const text of [
    '个人私密9918',
    '包含敏感成本9876',
    '私密内容9876',
    '## L2-对内业务区',
    '## L3-禁止',
    'sk-1234567890123456',
  ])
    await assert.rejects(publicGuard(get, { kb }, text));
  await publicGuard(get, { kb }, JSON.stringify(input));
});
test('T01/T02/T04 五项、未知字段、无来源、伪造引用、伪造 URL 与无效输出', () => {
  const valid = Array.from({ length: 5 }, (_, n) => ({
    title: '主题' + n,
    angle: '角度',
    audience: '读者',
    value: '价值',
    platformMode: 'ARTICLE',
    reason: '定位',
    missingFacts: [],
    sourceIds: [],
  }));
  const verify = (topics) => validateOutput('topicGenerate', JSON.stringify({ topics }), {});
  assert.deepEqual(verify(valid).topics, valid);
  for (const patch of [
    { title: '主题2' },
    { sourceIds: ['a'] },
    { url: 'extra' },
    { value: 'https://invalid.test' },
    { missingFacts: 42 },
    { platformMode: 'QQ' },
  ]) {
    assert.throws(() => verify([{ ...valid[0], ...patch }, ...valid.slice(1)]));
  }
  assert.throws(() => verify(valid.slice(1)));
  assert.throws(() => validateOutput('topicGenerate', '坏数据', {}));
});
test('P01/P03 仅可写日期槽位与原选题来源，不能伪造发布状态', () => {
  const input = { availableSlots: [0, 2], frequency: 2, topics: [{ id: 'x', sourceIds: ['a'] }] };
  const first = {
    slot: 0,
    title: '日程',
    platformMode: 'VIDEO',
    goal: '目标',
    topicId: null,
    sourceIds: [],
  };
  const second = { ...first, slot: 2, title: '另一项', topicId: 'x', sourceIds: ['a'] };
  const verify = (entry) =>
    validateOutput('planGenerate', JSON.stringify({ entries: [first, entry] }), input);
  assert.equal(verify(second).entries.length, 2);
  for (const patch of [
    { slot: 0 },
    { slot: 1 },
    { slot: 7 },
    { topicId: 'z' },
    { sourceIds: ['x'] },
    { status: 'PUBLISHED' },
  ])
    assert.throws(() => verify({ ...second, ...patch }));
});

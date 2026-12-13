import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  appType: 'custom',
  server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());
const {
  emptyWriting,
  basicTemplate,
  emptyDefinition,
  validateTemplate,
  validateDefinition,
  validateWriting,
  validateOpening,
  grade,
  duplicates,
  markdown,
  localChecks,
  lengthOf,
  duration,
  spoken,
} = await vite.ssrLoadModule('/src/core/writing.ts');
const { writingDigest, snapshot, policy, projectInput, parseResult, fingerprint, assertEvidence } =
  await vite.ssrLoadModule('/electron/writingPolicy.ts');
const rows = () => ({
  topicItems: [],
  projectRules: [],
  projectMaterials: [],
  draftAssets: [],
  workTopics: [],
  sourceItems: [],
  writingStrategies: [],
  planEntries: [],
  publicationFacts: [],
});
const ws = 'test-project';
const work = (state = {}) => ({
  workspaceId: ws,
  workId: 'work',
  id: 'draft',
  revisionNo: 1,
  revision: 1,
  workingState: { ...emptyWriting(), body: '验证稿件正文', ...state },
});
const parse = (task, data, input = {}, t = basicTemplate()) =>
  parseResult(task, JSON.stringify(data), input, t);

test('W01 两种口径、语速边界和标题独立计数，正文导出在先', () => {
  const state = {
    ...emptyWriting(),
    title: '一',
    body: ' 文 A !\n𠀀 22。😀',
    attachments: { tags: '不计入字数' },
  };
  assert.equal(lengthOf(spoken(state)), 8);
  assert.equal(lengthOf(spoken(state), 'HAN'), 2);
  assert.equal(lengthOf(spoken({ ...state, readTitle: true }), 'HAN'), 3);
  assert.deepEqual(duration(600, [180, 240]), [150, 200]);
  assert.equal(duration(600), null);
  const t = basicTemplate();
  t.count = { method: 'NON_WHITESPACE', min: 600, max: 800, speed: [180, 240], hard: false };
  t.output = ['tags', 'body', 'title'];
  validateTemplate(t);
  validateWriting(state, t);
  assert.equal(localChecks(state, t, [], []).warnings.length, 1);
  t.count.hard = true;
  assert.equal(localChecks(state, t, [], []).errors.length, 1);
  assert.throws(() => validateTemplate({ ...t, count: { ...t.count, min: 99 } }));
  assert.throws(() => validateTemplate({ ...t, count: { ...t.count, max: 5001 } }));
  const text = markdown({
    content: state.body,
    attachments: state.attachments,
    format: t,
    title: state.title,
    editorialState: 'FINAL',
  });
  assert.equal(text, state.body + '\n\n## 标签\n\n不计入字数\n\n## 标题\n\n一');
  assert.match(markdown({ content: '草稿', format: t }), /未定稿/);
});

test('R01/R02 可配置无评分与多维评分，封顶先于总分与单项检查', () => {
  const plain = basicTemplate('ARTICLE');
  validateTemplate(plain);
  assert.equal(grade({}, plain, true), null);
  assert.deepEqual(localChecks(work().workingState, plain, [], []).errors, []);
  const t = {
    ...plain,
    opening: {
      candidates: 2,
      requiredMechanisms: ['问题'],
      allowUserChoice: false,
      rubric: {
        dimensions: [
          { id: 'a', label: '清晰', min: 2, max: 3 },
          { id: 'b', label: '依据', min: 2, max: 3 },
        ],
        totalMin: 5,
        caps: [{ condition: 'UNRESOLVED_KEY_CLAIM', dimension: 'b', max: 1 }],
      },
    },
  };
  validateTemplate(t);
  const first = {
    text: '问',
    mechanism: '问题',
    bridge: '起承',
    risk: '无',
    scores: [
      { id: 'a', score: 3, reason: '目标明确' },
      { id: 'b', score: 3, reason: '依据充分' },
    ],
  };
  const second = { ...first, text: '例', mechanism: '示例' };
  const options = [first, second];
  validateOpening(options, t, false);
  assert.equal(grade(first, t, true).pass, false);
  assert.equal(grade(first, t, true).total, 4);
  assert.equal(grade(first, t, false).pass, true);
  assert.equal(
    grade({ ...first, scores: [first.scores[0], { ...first.scores[1], score: 0 }] }, t, false).pass,
    false,
  );
  assert.throws(() => validateOpening([first], t, false));
  assert.throws(() => validateOpening([first], t, true));
  assert.throws(() => validateOpening([first, first], t, false));
  assert.throws(() => validateOpening([{ ...first, extra: true }, second], t, false));
  assert.throws(() =>
    validateTemplate({ ...t, opening: { ...t.opening, rubric: { ...t.opening.rubric, totalMin: 7 } } }),
  );
  assert.throws(() =>
    validateDefinition({
      ...emptyDefinition(),
      kind: 'RULE',
      name: '规则',
      message: '表达',
      stages: ['WRITE'],
      constraint: 'EXEC',
    }),
  );
  assert.throws(() =>
    validateWriting({ ...emptyWriting(), strategyIds: ['one', 'two', 'three'] }, basicTemplate()),
  );
  const rules = ['REQUIRED', 'FORBID'].map((constraint, i) => ({
    constraint,
    message: '关键词',
    name: '条款' + i,
    stages: ['WRITE'],
  }));
  assert.ok(localChecks(work().workingState, plain, rules, []).errors.some((x) => x.includes('冲突')));
});

test('W02 严格模型契约，提炼、开篇、论断、选段、独立审核、发布材料均拒绝额外字段和越权来源', () => {
  const input = {
    sources: [{ id: 'ref', text: '测试材料' }],
    body: '正文的核实项',
    checks: ['事实'],
    output: ['summary', 'tags'],
    selectionDigest: 'selection-hash',
  };
  const cases = {
    profileExtract: { candidates: [{ name: '事实', message: '测试材料', refId: 'ref' }], missing: [] },
    openingCompare: {
      openings: [{ text: '如何判断', mechanism: '提问', scores: [], bridge: '引入经验', risk: '待核' }],
    },
    projectCompose: {
      title: '一个切口',
      body: '正文的核实项',
      claims: [{ text: '核实项', kind: '事实', refIds: ['ref'] }],
      missingFacts: [],
    },
    projectReview: {
      issues: [
        { checkId: '事实', quote: '核实项', reason: '需回看', suggestion: '补来源', severity: 'BLOCK' },
      ],
      unverified: [],
    },
    publishKit: { summary: '介绍', tags: '关键词' },
    rewrite: { replacement: '替换后的文字', selectionDigest: 'selection-hash' },
  };
  for (const [task, data] of Object.entries(cases)) {
    assert.deepEqual(parse(task, data, input), data);
    assert.throws(() => parse(task, { ...data, approved: true }, input));
    assert.throws(() => parseResult(task, 'bad-json', input));
  }
  for (const refIds of [['unknown'], ['ref', 'ref']]) {
    assert.throws(() =>
      parse(
        'projectCompose',
        { ...cases.projectCompose, claims: [{ ...cases.projectCompose.claims[0], refIds }] },
        input,
      ),
    );
  }
  assert.throws(() => parse('profileExtract', cases.profileExtract, { ...input, sources: [] }));
  assert.throws(() =>
    parse('projectCompose', { ...cases.projectCompose, body: '标题：被混入的标题' }, input),
  );
  assert.throws(() => parse('projectReview', cases.projectReview, { ...input, body: '另一个版本' }));
  assert.throws(() => parse('publishKit', { summary: '介绍' }, input));
  assert.throws(() => parse('rewrite', cases.rewrite, { ...input, selectionDigest: 'other' }));
});

test('S05 仅策划授权的选题与派生开篇不能进入正文，同文换授权、改动、撤销和更换项目均拒绝', () => {
  const m = {
    id: 'material',
    workspaceId: ws,
    text: '批准的摘录\nLOCAL_TRAP',
    kind: 'TOPIC',
    sourceState: 'CURRENT',
    revision: 1,
    targetId: 't',
  };
  const db = {
    ...rows(),
    projectMaterials: [m],
    topicItems: [{ id: 't', materialId: m.id, kind: 'IMPORTED', title: 'LOCAL_TRAP' }],
  };
  const p = policy();
  const draft = work({ topicIds: ['t'] });
  const run = (task = 'openingCompare') => projectInput(snapshot(db, p, ws), p, draft, task);
  assert.throws(() => run());
  const g = { digest: writingDigest(m), at: 1, uses: ['PLAN'], excerpt: '批准的摘录' };
  p.grants[m.id] = g;
  const res = run();
  assert.match(JSON.stringify(res.input), /批准的摘录/);
  assert.doesNotMatch(JSON.stringify(res.input), /TRAP/);
  assert.throws(() => run('projectCompose'));
  p.lineage[draft.id] = res.parents;
  draft.workingState.topicIds = [];
  assert.throws(() => run('projectCompose'));
  p.grants[m.id] = { ...g, uses: ['PLAN', 'WRITE'], at: 2 };
  assert.throws(() => run('projectCompose'));
  delete p.lineage[draft.id];
  db.planEntries = [
    { id: 'entry', parentMaterialIds: [m.id], parentGrantDigests: { [m.id]: writingDigest(g) } },
  ];
  draft.workingState.planId = 'entry';
  assert.throws(() => run('projectCompose'));
  draft.workingState.planId = '';
  draft.workingState.topicIds = ['t'];
  assert.ok(run('projectCompose'));
  m.sourceState = 'DETACHED';
  assert.throws(() => run());
  m.sourceState = 'CURRENT';
  delete p.grants[m.id];
  assert.throws(() => run());
  assert.throws(() => projectInput(snapshot(rows(), p, 'unrelated'), p, draft, 'openingCompare'));
});

test('W03b 审批摘要绑定草稿、修订、证据及原始正文，密钥顺序不影响摘要', () => {
  const source = { id: 's', snippet: '片段' };
  const s = snapshot({ ...rows(), sourceItems: [source] }, policy(), ws);
  const d = work({
    sourceIds: ['s'],
    claims: [{ text: '核实', note: '已查证', refIds: ['s'], key: true, kind: '事实' }],
  });
  const initial = fingerprint(s, d);
  assert.equal(writingDigest({ a: 1, b: 2 }), writingDigest({ b: 2, a: 1 }));
  for (const patch of [{ id: 'new' }, { revision: 2 }, { workId: 'new-work' }, { revisionNo: 2 }]) {
    assert.notEqual(fingerprint(s, { ...d, ...patch }), initial);
  }
  for (const patch of [{ body: '验证稿件正文 ' }, { attachments: { tags: '标记' } }]) {
    assert.notEqual(fingerprint(s, { ...d, workingState: { ...d.workingState, ...patch } }), initial);
  }
  assertEvidence(s, d.workingState, 0);
  source.snippet = '已更新';
  assert.notEqual(fingerprint(s, d), initial);
  d.workingState.claims[0].note = '';
  assert.throws(() => assertEvidence(s, d.workingState, 0));
  assert.ok(
    localChecks(
      d.workingState,
      { ...basicTemplate(), evidence: { requireKeyClaims: true } },
      [],
      [false],
    ).errors.length,
  );
});

test('W04 归一标题、连续片段、署名与修订排除', () => {
  const text = '这是一个用于验证连续文字检查的合成示例。';
  const d = work({ title: '测试 标题', body: text + '结束语', signature: text });
  const previous = { id: 'old', workId: 'other', content: '前一句。' + text, title: '测试标题' };
  const hits = duplicates(d.workingState, [previous], d.workId);
  assert.ok(hits.some((h) => h.kind === '标题相同'));
  assert.ok(hits.some((h) => h.kind === '固定署名'));
  assert.deepEqual(duplicates(d.workingState, [previous], previous.workId), []);
});

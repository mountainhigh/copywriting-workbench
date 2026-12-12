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
  checkArticle,
  checkConflicts,
  localDay,
  methodFromAnalysis,
  openSlots,
  replacementIds,
  shiftDay,
  validDay,
  verifySchedule,
  weekDates,
} = await vite.ssrLoadModule('/src/core/plans.ts');
const { validateOutput } = await vite.ssrLoadModule('/electron/contract.ts');

test('A01 空白、纯链接均提示补正文，文章中的链接可保留；缺结构的输出拒绝入库', () => {
  for (const value of [
    ' ',
    ' https://example.com ',
    'http://example.com\nhttps://example.com/2',
    'www.example.com',
  ]) {
    assert.throws(() => checkArticle(value), /正文/);
  }
  assert.equal(checkArticle(' 正文 https://example.com '), '正文 https://example.com');
  assert.throws(() => validateOutput('contentAnalyze', '{"sections":[]}', {}));
});

test('A02 保存策略只带方法、禁忌和本地关联，不附带原文、指标或观察', () => {
  const original = {
    inputText: '作品-私有内容',
    inputUrl: 'https://example.com',
    userMetrics: '实际数据',
    inputTitle: '原始标题',
    createdAt: Date.now(),
    id: 'original',
    sections: ['定位', '开头', '节奏'].map((name) => ({ name, observation: '文章原句', method: '分析' + name })),
    reuseRules: ['先呈现读者的问题'],
    avoid: ['禁止照搬原文'],
    warnings: [],
  };
  const result = validateOutput(
    'contentAnalyze',
    JSON.stringify({
      sections: original.sections,
      reuseRules: original.reuseRules,
      avoid: original.avoid,
      warnings: [],
    }),
    {}
  );
  const method = methodFromAnalysis({ ...original, ...result });
  assert.equal(method.sourceAnalysisId, 'original');
  assert.equal(method.kind, 'CONTENT_METHOD');
  assert.deepEqual(method.rules, original.reuseRules);
  assert.deepEqual(method.avoid, original.avoid);
  assert.doesNotMatch(JSON.stringify(method), /私有内容|example\.com|实际数据|原始标题|文章原句/);
  assert.deepEqual(methodFromAnalysis({ ...original, reuseRules: [] }).rules, [
    '分析定位',
    '分析开头',
    '分析节奏',
  ]);
});

const dates = weekDates('2026-12-29');
test('P01 本地今天、跨年、跨月、闰年、下一周与日期合法性', () => {
  assert.equal(localDay(new Date(2026, 11, 31, 0, 1)), '2026-12-31');
  assert.equal(localDay(new Date(2026, 11, 31, 23, 59)), '2026-12-31');
  assert.deepEqual(dates, [
    '2026-12-29',
    '2026-12-30',
    '2026-12-31',
    '2027-01-01',
    '2027-01-02',
    '2027-01-03',
    '2027-01-04',
  ]);
  assert.equal(shiftDay(dates[0], 7), '2027-01-05');
  assert.equal(shiftDay('2024-03-01', -1), '2024-02-29');
  for (const bad of ['2026-02-29', '2026-04-31', '2026-01-1', '2026-00-01', '']) {
    assert.equal(validDay(bad), false);
    assert.throws(() => weekDates(bad));
  }
});

test('P01 频率 1 到 7，禁止重复、越界、伪造选题和跨选题来源', () => {
  const make = (slot) => ({
    slot,
    title: '选题' + slot,
    platformMode: 'ARTICLE',
    goal: '品牌',
    topicId: 't',
    sourceIds: ['s'],
  });
  const verify = (entries, frequency = entries.length) =>
    validateOutput('planGenerate', JSON.stringify({ entries }), {
      frequency,
      availableSlots: [0, 1, 2, 3, 4, 5, 6],
      topics: [
        { id: 't', sourceIds: ['s'] },
        { id: 'other', sourceIds: ['other-id'] },
      ],
    });
  for (let n = 1; n <= 7; n++) {
    const rows = Array.from({ length: n }, (_, i) => make(i));
    assert.deepEqual(verify(rows).entries, rows);
    assert.deepEqual(replacementIds(dates, rows, n, [], [], []), []);
  }
  assert.throws(() => verify([make(0), { ...make(0), title: '另一个标题' }]));
  assert.throws(() => verify([make(7)]));
  assert.throws(() => verify([make(0)], 2));
  assert.throws(() => verify([{ ...make(0), topicId: 'unknown' }]));
  assert.throws(() => verify([{ ...make(0), sourceIds: ['other-id'] }]));
});

const rows = ['DRAFTED', 'PUBLISHED', 'TODO', 'TODO', 'SKIPPED', 'TODO'].map((status, index) => ({
  id: 'entry' + index,
  date: dates[index],
  status,
  updatedAt: index,
  sessionId: index === 5 ? 'session' : undefined,
}));

test('P02 手动调整日期只检查其他条目，并在写入前重新核对冲突', () => {
  assert.deepEqual(checkConflicts(rows, dates[0], rows[0].id), []);
  assert.deepEqual(checkConflicts(rows, dates[1], rows[0].id), [rows[1]]);
  verifySchedule([rows[1]], checkConflicts(rows, dates[1]));
  assert.throws(() => verifySchedule([], checkConflicts(rows, dates[1])));
  assert.throws(() => checkConflicts(rows, ''));
});

test('P03 保护未选择的待办、已成稿、已发布、已跳过及已开始的安排', () => {
  const all = rows.map((x) => x.id);
  assert.deepEqual(openSlots(dates, rows, []), [6]);
  assert.deepEqual(openSlots(dates, rows, all), [2, 3, 6]);
  assert.deepEqual(replacementIds(dates, [{ slot: 2 }, { slot: 6 }], 2, rows, rows, all), ['entry2']);
  for (const slot of [0, 1, 4, 5]) assert.throws(() => replacementIds(dates, [{ slot }], 1, rows, rows, all));
  assert.throws(() => replacementIds(dates, [{ slot: 2 }], 1, rows, rows, []));
  assert.throws(() => replacementIds(dates, [{ slot: 2 }, { slot: 2 }], 2, rows, rows, all));
  for (const changed of [
    { status: 'DRAFTED' },
    { draftAssetId: 'new' },
    { sessionId: 'new' },
    { updatedAt: 200 },
  ]) {
    const current = rows.map((x, i) => (i === 2 ? { ...x, ...changed } : x));
    assert.throws(() => replacementIds(dates, [{ slot: 2 }], 1, rows, current, all));
  }
});

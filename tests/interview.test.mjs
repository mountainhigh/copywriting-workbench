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
  approvedAnswers,
  editAnswer,
  initialAnswers,
  privateMarkdown,
  publicMarkdown,
  questions,
  skillMarkdown,
  styleFromAnswers,
} = await vite.ssrLoadModule('/src/core/interview.ts');
const { parseKnowledgeBase } = await vite.ssrLoadModule('/src/core/kbParser.ts');
const { assemble, publicGuard } = await vite.ssrLoadModule('/electron/context.ts');
const { workspace } = await vite.ssrLoadModule('/src/core/creative.ts');

const approve = (id, text) => ({
  ...editAnswer(id, text),
  confirmed: true,
  visibility: 'APPROVED_EXTERNAL',
});
const demo = {
  identity: '流程设计师',
  coreAdvantage: '拆分任务',
  targetAudience: '管理者',
  toneAndStyle: '克制，短句',
  forbiddenRules: '不用绝对化表述',
};
const allowed = Object.entries(demo).map(([id, value]) => approve(id, value));
const traps = [
  approve('private', 'PRIVATE_TRAP'),
  approve('unrecognized', 'UNKNOWN_TRAP'),
  { ...approve('goal', 'LOCAL_TRAP'), visibility: 'LOCAL_ONLY' },
  { ...approve('stories', 'UNCHECKED_TRAP'), confirmed: false },
  editAnswer('examples', 'EDITED_TRAP', 'RAW_TRAP'),
];

test('K01/K05 离线固定访谈默认不允许外发，补充仅取已审核个人公开切片', () => {
  assert.equal(questions.length, 8);
  assert.equal(publicMarkdown(initialAnswers()), '');
  const kb = parseKnowledgeBase(
    '旧版.md',
    '# 个人档案\n- **身份与专业定位**：顾问\n其他资料\n## 私有管理库\nPRIVATE_TRAP'
  );
  assert.throws(() => initialAnswers(kb));
  const rows = initialAnswers({ ...kb, reviewed: true });
  assert.equal(rows.find((a) => a.questionId === 'identity').text, '顾问');
  assert.equal(rows.find((a) => a.questionId === 'targetAudience').text, '');
  assert.match(JSON.stringify(rows), /其他资料/);
  assert.doesNotMatch(JSON.stringify(rows), /TRAP/);
  assert.equal(publicMarkdown(rows), '');
  assert.throws(() => initialAnswers({ ...kb, reviewed: true, entityType: 'ENTERPRISE' }));
});

test('K02 私有、未知和未确认字段被排除，保留本地原回答，审核内容修改后撤回原授权', () => {
  const identity = { ...approve('identity', '审定内容'), recorded: 'ORIGINAL_TRAP' };
  const answers = [identity, ...traps];
  assert.deepEqual(approvedAnswers(answers), [{ questionId: 'identity', text: '审定内容' }]);
  const text = publicMarkdown(answers);
  assert.doesNotMatch(text, /TRAP/);
  assert.equal(parseKnowledgeBase('档案.md', text).dna.targetAudience, '待补充');
  assert.equal(publicMarkdown([editAnswer('identity', '改过的内容', identity.text)]), '');
  const local = privateMarkdown({ answers });
  assert.match(local, /PRIVATE_TRAP/);
  assert.match(local, /ORIGINAL_TRAP/);
  assert.equal(parseKnowledgeBase('访谈.md', local).l1PublicContent, '');
});

test('K03 公开文档经原解析器提取五项 DNA，保留作品换行与追问的批准内容', () => {
  const text = publicMarkdown([
    ...allowed,
    ...traps,
    approve('examples', '上段\n下段'),
    approve('followup2', '公开补充'),
  ]);
  const kb = parseKnowledgeBase('个人创作档案.md', text);
  assert.equal(kb.entityType, 'PERSONAL');
  assert.deepEqual(kb.dna, demo);
  assert.match(kb.l1PublicContent, /上段\n> 下段/);
  assert.match(kb.l1PublicContent, /公开补充/);
  assert.doesNotMatch(kb.l1PublicContent, /TRAP/);
});

test('K04 Skill 使用审核后的档案，保留合法 YAML 边界并阻止标题注入', () => {
  const style = styleFromAnswers([...allowed, ...traps]);
  assert.ok(style.rules.length >= 3 && style.rules.length <= 8);
  const text = skillMarkdown({ ...style, name: '示例: "名称"\n---\nhidden: yes' });
  assert.equal(text.match(/^---$/gm).length, 2);
  assert.match(text, /^---\nname: ".+"\ndescription: .+\n---\n/);
  assert.doesNotMatch(text, /TRAP|^hidden:/m);
  for (const item of [...Object.values(demo), '任务流程', '输入', '输出', '禁止事项'])
    assert.ok(text.includes(item));
});

test('S01/S02/S03 受信任访谈组装器忽略伪造回答，拒绝跨主体、旧版与超限追问', async () => {
  const mode = 'PERSONAL';
  const row = {
    id: 'interview-1',
    entityMode: mode,
    workspaceId: workspace(mode),
    reviewRevision: 6,
    followupCount: 1,
    answers: [...allowed, ...traps],
  };
  const get = async (table, ids) => {
    assert.equal(table, 'kbInterviews');
    return ids === null || ids.includes(row.id) ? [row] : [];
  };
  const input = {
    interviewId: row.id,
    revision: 6,
    approvedAnswers: [approve('identity', 'SPOOF_TRAP')],
  };
  for (const task of ['interviewFollowup', 'interviewOrganize', 'styleBuild']) {
    const request = { mode, task, input };
    const payload = await assemble(request, get, {});
    assert.deepEqual(payload.approvedAnswers, approvedAnswers(allowed));
    assert.doesNotMatch(JSON.stringify(payload), /TRAP/);
    await publicGuard(get, {}, JSON.stringify(payload));
    await assert.rejects(assemble({ ...request, mode: 'ENTERPRISE' }, get, {}));
    await assert.rejects(assemble({ ...request, input: { ...input, revision: 5 } }, get, {}));
  }
  await assert.rejects(publicGuard(get, {}, 'PRIVATE_TRAP'));
  await assert.rejects(publicGuard(get, {}, 'RAW_TRAP'));
  row.followupCount = 3;
  await assert.rejects(assemble({ mode, task: 'interviewFollowup', input }, get, {}));
});

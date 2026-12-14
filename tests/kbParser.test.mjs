import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
});
after(() => vite.close());
const { parseKnowledgeBase, buildSafeContextForLLM, assertKnowledgeImport, containsIsolatedKnowledge } =
  await vite.ssrLoadModule('/src/core/kbParser.ts');
const { webRuntime } = await vite.ssrLoadModule('/src/core/webRuntime.ts');
const { enterScope } = await vite.ssrLoadModule('/src/core/project.ts');

const publicSection = [
  '## L1 对外创作可用区',
  '核心 5 项 DNA；仅限已授权的对外创作信息。',
  '### 1. 核心定位',
  '- 身份与核心业务：园艺课程讲师',
  '- 解决的问题：日常养护',
  '### 2. 差异化与代表观点',
  '- 本人观点：按土壤状态调整浇水',
  '### 3. 目标受众与核心痛点',
  '- 目标受众：初学者',
  '### 4. 风格与口癖规则',
  '- 表达规则：先演示后解释',
  '### 5. 禁词表与反例黑名单',
  '- 禁词及反例：不承诺成活率',
  '### 6. 已授权真实素材卡',
  '- 事实：春季播种',
].join('\n');
const privateSection = [
  '## L2 私有与敏感隔离区',
  '严禁对外发送。',
  '- 隐私边界与不公开事项：LOCAL_ONLY_102',
  '- 待核实 / 冲突项记录：LOCAL_CHECK_103',
  '- 身份与核心业务：LOCAL_DNA_104',
].join('\n');

test('课堂模板两种显式主体覆盖传入模式，五项 DNA 仅来自 L1，L2 不能进内部助手', () => {
  for (const [label, mode, other] of [
    ['- 主体类型：个人 IP', 'PERSONAL', 'ENTERPRISE'],
    ['**主体类型**: 企业官号', 'ENTERPRISE', 'PERSONAL'],
  ]) {
    const text = ['\uFEFF# 初稿', label, '- 身份与核心业务：HEADER_TRAP', publicSection, privateSection].join('\n');
    const kb = parseKnowledgeBase('知识库.md', text.replaceAll('\n', '\r\n'), other);
    assert.equal(kb.entityType, mode);
    assert.equal(kb.detectedMode, mode);
    assert.equal(kb.requiresFullTextConfirmation, false);
    assert.equal(kb.l1PublicContent, publicSection);
    assert.equal(kb.l2InternalContent, '');
    assert.equal(kb.blockedCharCount, privateSection.length);
    assert.deepEqual(kb.dna, {
      identity: '园艺课程讲师',
      coreAdvantage: '按土壤状态调整浇水',
      targetAudience: '初学者',
      toneAndStyle: '先演示后解释',
      forbiddenRules: '不承诺成活率',
    });
    assert.doesNotMatch(buildSafeContextForLLM(kb, true), /HEADER_TRAP|LOCAL_|L2/);
    assert.doesNotThrow(() => assertKnowledgeImport(kb, { text }, true));
  }
});

test('L1-only 仍裁去文件头。L3 一律隔离，旧式 L2 内部审批机制不变', () => {
  const section = parseKnowledgeBase('说明.txt', '# 头部\n' + publicSection, 'PERSONAL');
  assert.equal(section.l1PublicContent, publicSection);
  assert.equal(section.blockedCharCount, 0);
  assert.equal(section.requiresFullTextConfirmation, false);
  const legacy = parseKnowledgeBase(
    '资料.md', '## 一、L1-公开\n公开文字\n## 二、L2-内部\n合成价格\n## 三、L3-隔离\n隔离文字', 'PERSONAL',
  );
  assert.equal(legacy.entityType, 'ENTERPRISE');
  assert.doesNotMatch(buildSafeContextForLLM(legacy), /合成价格|隔离文字/);
  assert.match(buildSafeContextForLLM(legacy, true), /合成价格/);
  assert.doesNotMatch(buildSafeContextForLLM(legacy, true), /隔离文字/);
  assert.throws(() => buildSafeContextForLLM({ ...legacy, l2InternalContent: '伪造区域' }, true));
});

test('直接粘贴和附件也拦截私有、混淆分区，允许旧式内部 L2 进入后续授权流程', () => {
  for (const content of [privateSection, '## L2-私有与敏感隔离区', '## Ｌ３-隔离', '### L2-内部', '## L\u200B2-内部']) {
    assert.equal(containsIsolatedKnowledge(content), true);
  }
  assert.equal(containsIsolatedKnowledge(publicSection), false);
  assert.equal(containsIsolatedKnowledge('## 二、L2-对内业务\n测试业务条款'), false);
});

test('缺失、错序、重复、混淆、代码围栏及敏感分区不回退到全文导入', async () => {
  const examples = [
    privateSection,
    '## L3-私有\n敏感数据',
    privateSection + '\n' + publicSection,
    publicSection + '\n' + privateSection + '\n' + privateSection,
    publicSection + '\n##L2 私有',
    publicSection + '\n### L2-内部',
    publicSection + '\n## L2 私有与敏感隔离区（另）',
    publicSection + '\n## Ｌ２ 内部',
    publicSection + '\n## L\u200B2 私有',
    publicSection + '\n## **L2**-内部',
    publicSection + '\n## L1 私有与敏感隔离区',
    publicSection + '\n## 私有与敏感隔离区',
    '主体类型：企业官号\n主体类型：个人IP\n' + publicSection,
    '普通说明\n- 隐私边界与不公开事项：不可外发',
    '\x60\x60\x60md\n' + publicSection + '\n\x60\x60\x60',
    '## 私有管理库 · 完整访谈档案\n仅本地',
    '## L1 对外创作可用区',
  ];
  for (const text of examples) {
    const doc = { name: '异常.md', text, confirmFullText: true };
    const kb = parseKnowledgeBase(doc.name, text);
    assert.equal(kb.l1PublicContent, '', text);
    assert.equal(kb.l2InternalContent, '');
    assert.equal(kb.requiresFullTextConfirmation, false);
    assert.throws(() => assertKnowledgeImport(kb, doc, true));
    await assert.rejects(webRuntime.previewKnowledge(doc), /公开内容/);
    await assert.rejects(webRuntime.saveKnowledge(doc, 'PERSONAL'), /公开内容/);
  }
});

test('普通 MD/TXT 在当前工作区预览，必须明确确认且不可复用异文、异代次预览', async () => {
  for (const mode of ['ENTERPRISE', 'PERSONAL']) {
    for (const ext of ['md', 'TXT']) {
      const owner = { entityMode: mode, workspaceId: 'local-' + mode.toLowerCase(), epoch: crypto.randomUUID() };
      enterScope(owner);
      const doc = { name: '园艺.' + ext, text: '春季庭院课程' };
      const kb = await webRuntime.previewKnowledge(doc);
      assert.equal(kb.entityType, mode);
      assert.equal(kb.detectedMode, undefined);
      assert.equal(kb.requiresFullTextConfirmation, true);
      assert.equal(kb.l1PublicContent, doc.text);
      assert.doesNotThrow(() => assertKnowledgeImport(kb, { ...doc, confirmFullText: true }, true));
      await assert.rejects(webRuntime.saveKnowledge(doc, mode), /全文可公开/);
      await assert.rejects(webRuntime.saveKnowledge({ ...doc, confirmFullText: 'true' }, mode));
      await assert.rejects(webRuntime.saveKnowledge({ ...doc, text: '不同内容', confirmFullText: true }, mode), /预览/);
      enterScope({ ...owner, epoch: crypto.randomUUID() });
      await assert.rejects(webRuntime.saveKnowledge({ ...doc, confirmFullText: true }, mode), /预览/);
    }
  }
  assert.equal(parseKnowledgeBase('旧.docx', '普通文稿', 'ENTERPRISE').l1PublicContent, '');
  assert.equal(parseKnowledgeBase('旧.docx', '普通文稿', 'PERSONAL').l1PublicContent, '普通文稿');
});

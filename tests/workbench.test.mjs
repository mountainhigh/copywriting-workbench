import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test, after } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
});
after(() => vite.close());
const { parseKnowledgeBase, buildSafeContextForLLM } =
  await vite.ssrLoadModule('/src/core/kbParser.ts');
const { parseOutputToCards } = await vite.ssrLoadModule('/src/core/outputParser.ts');
const enterprise = await readFile(
  new URL('../fixtures/sample-enterprise-kb-l2-trap.md', import.meta.url),
  'utf8',
);
const personal = await readFile(new URL('../fixtures/sample-personal-kb.md', import.meta.url), 'utf8');

test('知识库解析保留 L1，仅内部可显式加载 L2，隔离 L3 和未审核头部', () => {
  const kb = parseKnowledgeBase('企业.md', enterprise);
  assert.equal(kb.entityType, 'ENTERPRISE');
  assert.match(kb.l1PublicContent, /C-001/);
  const publicContext = buildSafeContextForLLM(kb, false);
  const internalContext = buildSafeContextForLLM(kb, true);
  assert.doesNotMatch(publicContext, /3\.2\s*万元|\b40%|通讯录|内部业务核心风控红线/);
  assert.match(internalContext, /3\.2\s*万元/);
  assert.doesNotMatch(internalContext, /通讯录|内部业务核心风控红线/);
  assert.equal(
    parseKnowledgeBase('混乱.md', '# 企业知识库\n## L2-内部\n报价\n## L1-公开\n内容').l1PublicContent,
    '',
  );
  assert.equal(parseKnowledgeBase('没有 L1.md', '# 企业知识库\n内部草稿').l1PublicContent, '');
  assert.equal(parseKnowledgeBase('个人.md', personal).entityType, 'PERSONAL');
});

test('结构化输出中的 A/B/C、标题、正文、分镜和口播可独立读取', () => {
  const cards = parseOutputToCards(`### 朋友圈主文 A
示例 A
### 朋友圈主文 B
示例 B
### 朋友圈主文 C
示例 C
### 评论区神补刀
> 随时交流。
### 配图建议
白板。
### 公众号备选标题
1. 标题甲
2. 标题乙
### 公众号正文
示例正文。
### 视频号视觉与标签
封面。
### 视频号60秒分镜表
分镜。
### 纯净口播逐字稿
> 一二三四，ABCDE 五六七八。`);
  assert.equal(cards.filter((card) => card.cardType === 'MOMENTS_MAIN').length, 3);
  assert.equal(cards.find((card) => card.cardType === 'MOMENTS_COMMENT')?.content, '随时交流。');
  for (const kind of ['ARTICLE_TITLES', 'ARTICLE_BODY', 'VIDEO_META', 'VIDEO_STORYBOARD']) {
    assert.ok(
      cards.some((card) => card.cardType === kind),
      kind,
    );
  }
  const voice = cards.find((card) => card.cardType === 'VIDEO_CLEAN_VOICEOVER');
  assert.equal(voice?.charCount, 8);
  assert.equal(voice?.estimatedSeconds, 2);
});

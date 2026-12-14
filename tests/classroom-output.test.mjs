import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  esbuild: { jsx: 'automatic' },
  server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
});
after(() => vite.close());
const { cleanVoiceover, voiceoverCopy, parseOutputToCards } = await vite.ssrLoadModule(
  '/src/core/outputParser.ts',
);
const { RiskMarkdown } = await vite.ssrLoadModule('/src/components/RiskMarkdown.tsx');
const { MarkdownText } = await vite.ssrLoadModule('/src/components/MarkdownText.tsx');

test('逐字稿在解析、重新复制旧卡片时都剔除 Markdown、动作、时间轴和空行', () => {
  const raw = [
    '\x60\x60\x60markdown',
    '> （镜头拉近（特写））**一二三四**，(微笑)',
    ' ',
    '- [00:01-00:02] 口播：\x60五六\x60[七八](https://example.org)！',
    '![封面](https://example.org/image.png)',
    '【画面切换】[停顿 1 秒]',
    '\x60\x60\x60',
  ].join('\r\n');
  const expected = '一二三四，\n五六七八！';
  assert.deepEqual(voiceoverCopy(raw), {
    content: expected,
    charCount: 8,
    estimatedSeconds: 2,
    toast: '✅ 已复制纯净口播稿（共 8 字 · 预计 2 秒），可直接粘贴至视频号流水线',
  });
  for (const heading of [
    '### 纯净口播逐字稿',
    '### **【纯净口播逐字稿】**',
    '【纯净口播逐字稿】',
    '### 🎬 视频号纯净口播逐字稿（约60秒）',
  ]) {
    const cards = parseOutputToCards(heading + '\r\n' + raw + '\r\n### 公众号正文\r\n**原文**');
    const card = cards.find((c) => c.cardType === 'VIDEO_CLEAN_VOICEOVER');
    assert.equal(card.content, expected);
    assert.equal(card.charCount, 8);
    assert.equal(card.estimatedSeconds, 2);
    assert.equal(cleanVoiceover(card.content), expected);
    assert.equal(cards.find((c) => c.cardType === 'ARTICLE_BODY').content, '**原文**');
  }
});

test('保留事实、英文、数字和标点，分镜串入只提取逐字稿列，空稿不冒充可复制内容', () => {
  const raw =
    '0-3秒：报价 12 元（含税），用 AI。<br/>镜头：切全景。\n| 时段 | 口播逐字稿 | 画面 |\n| --- | --- | --- |\n| 4秒 | __继续说__！ | 远景 |';
  assert.equal(cleanVoiceover(raw), '报价 12 元含税，用 AI。\n继续说！');
  assert.equal(cleanVoiceover(' （动作：点头） \n(停顿)\n\n---'), '');
  assert.equal(cleanVoiceover('（缓慢靠近镜头）先说重点。（双手摊开）'), '先说重点。');
  assert.equal(voiceoverCopy('一'.repeat(240)).estimatedSeconds, 60);
  assert.equal(cleanVoiceover('00:05 **第一句。**\n00:12\n第二句。'), '第一句。\n第二句。');
  assert.equal(
    parseOutputToCards('### 纯净口播逐字稿\n（镜头向前）').some(
      (c) => c.cardType === 'VIDEO_CLEAN_VOICEOVER',
    ),
    false,
  );
});

test('合同审查表格、加粗、列表支持三级颜色，保留原文并转义不可信 HTML', () => {
  const text =
    '| 级别 | 条款 |\n| --- | --- |\n| **🔴 高危** | 付款 |\n| 🟡 中风险 | 验收 |\n| 低风险 | 结算 |\n\n- 高风险：<script>危险</script>\n- 降低风险\n- \x60中风险\x60';
  const html = renderToStaticMarkup(createElement(RiskMarkdown, { text }));
  assert.match(html, /<table>/);
  assert.match(html, /<strong><span class="risk-label risk-label--high">🔴 高危/);
  assert.match(html, /risk-label--medium">🟡 中风险/);
  assert.match(html, /risk-label--low">低风险/);
  assert.match(html, /<li>降低风险<\/li>/);
  assert.match(html, /<code>中风险<\/code>/);
  assert.equal(html.match(/risk-label--/g)?.length, 4);
  const compact = renderToStaticMarkup(
    createElement(RiskMarkdown, { text: '【红】 付款\n黄灯 验收\n绿色预警 结算' }),
  );
  assert.match(compact, /risk-label--high">红/);
  assert.match(compact, /risk-label--medium">黄灯/);
  assert.match(compact, /risk-label--low">绿色预警/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
  const plain = renderToStaticMarkup(createElement(MarkdownText, { text }));
  assert.doesNotMatch(plain, /risk-label/);
  assert.equal(html.replace(/<span class="risk-label risk-label--\w+">|<\/span>/g, ''), plain);
});

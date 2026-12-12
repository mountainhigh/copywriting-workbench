import { OutputCard } from '../types/workbench';

/**
 * 将 AI 生成的 Markdown 文本自动拆解为右侧栏的独立结构化卡片，
 * 方便学员一键复制主文、评论区补刀、纯净口播逐字稿，并自动统计字数与口播时长。
 */
export function parseOutputToCards(markdownText: string): OutputCard[] {
  const text = markdownText.trim();
  if (!text) return [];

  const cards: OutputCard[] = [];

  // 辅助函数：提取指定 ### 标题下的正文内容
  const extractSection = (headingKeyword: string): string | null => {
    const headings = Array.from(text.matchAll(/^###[ \t]+([^\n]+)[ \t]*$/gm));
    const index = headings.findIndex(m => m[1].trim() === headingKeyword);
    if (index < 0) return null;
    const heading = headings[index];
    const start = (heading.index ?? 0) + heading[0].length;
    const end = headings[index + 1]?.index ?? text.length;
    return text.slice(start, end).trim() || null;
  };

  // 1. 朋友圈主文
  for (const variant of ['A', 'B', 'C', ''] as const) {
    const momentsMain = extractSection('朋友圈主文' + (variant ? ' ' + variant : ''));
    if (!momentsMain) continue;
    cards.push({
      id: 'card-moments-main-' + (variant || 'legacy'),
      platform: 'MOMENTS',
      cardType: 'MOMENTS_MAIN',
      title: '朋友圈主文 ' + (variant || ''),
      content: momentsMain,
      charCount: countChineseAndWords(momentsMain),
    });
  }

  // 2. 评论区神补刀
  const momentsComment = extractSection('评论区神补刀');
  if (momentsComment) {
    cards.push({
      id: 'card-moments-comment',
      platform: 'MOMENTS',
      cardType: 'MOMENTS_COMMENT',
      title: '🎯 评论区神补刀（发圈后1分钟补）',
      content: momentsComment.replace(/^>\s*/gm, '').trim(),
      charCount: countChineseAndWords(momentsComment),
    });
  }

  // 3. 配图建议
  const momentsPhoto = extractSection('配图建议');
  if (momentsPhoto) {
    cards.push({
      id: 'card-moments-photo',
      platform: 'MOMENTS',
      cardType: 'MOMENTS_PHOTO',
      title: '📷 朋友圈配图建议',
      content: momentsPhoto,
      charCount: countChineseAndWords(momentsPhoto),
    });
  }

  // 4. 公众号标题与正文
  const articleTitles = extractSection('公众号备选标题');
  const articleBody = extractSection('公众号正文');
  if (articleTitles) {
    cards.push({
      id: 'card-article-titles',
      platform: 'ARTICLE',
      cardType: 'ARTICLE_TITLES',
      title: '公众号备选标题',
      content: articleTitles,
      charCount: countChineseAndWords(articleTitles),
    });
  }
  if (articleBody) cards.push({ id: 'card-article-body', platform: 'ARTICLE', cardType: 'ARTICLE_BODY', title: '公众号正文', content: articleBody, charCount: countChineseAndWords(articleBody) });

  // 5. 视频号视觉与分镜
  const videoMeta = extractSection('视频号视觉与标签');
  const videoBoard = extractSection('视频号60秒分镜表');
  if (videoMeta) cards.push({ id: 'card-video-meta', platform: 'VIDEO', cardType: 'VIDEO_META', title: '视频号视觉与标签', content: videoMeta, charCount: countChineseAndWords(videoMeta) });
  if (videoBoard) {
    cards.push({
      id: 'card-video-board',
      platform: 'VIDEO',
      cardType: 'VIDEO_STORYBOARD',
      title: '视频号60秒分镜表',
      content: videoBoard,
      charCount: countChineseAndWords(videoBoard),
    });
  }

  // 6. 视频号纯净口播逐字稿（直连模块4自动化视频流水线）
  const cleanVoiceover = extractSection('纯净口播逐字稿');
  if (cleanVoiceover) {
    // 剥离可能的引用符号 > 或代码块包裹，确保纯净可复制
    const cleaned = cleanVoiceover
      .replace(/^```[^\n]*\n|\n?```$/g, '')
      .replace(/^>\s*/gm, '')
      .trim();
    const chars = countChineseAndWords(cleaned);
    // 按 240 字/分钟估算口播秒数
    const estSec = Math.round((chars / 240) * 60);

    cards.push({
      id: 'card-video-clean',
      platform: 'VIDEO',
      cardType: 'VIDEO_CLEAN_VOICEOVER',
      title: '🎬 视频号纯净口播逐字稿（直连视频流水线）',
      content: cleaned,
      charCount: chars,
      estimatedSeconds: estSec,
    });
  }

  // 兜底：若用户做了自由对话未按标准标题输出，生成整块卡片
  if (cards.length === 0) {
    cards.push({
      id: 'card-raw-fallback',
      platform: 'META',
      cardType: 'RAW_FALLBACK',
      title: '📝 生成结果成稿',
      content: text,
      charCount: countChineseAndWords(text),
    });
  }

  return cards;
}

function countChineseAndWords(str: string): number {
  return (str.match(/[\u3400-\u9fff]/g) ?? []).length;
}

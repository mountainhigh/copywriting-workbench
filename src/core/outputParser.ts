import type { OutputCard } from '../types/workbench';

// 仅在明确的提示位置识别舞台指令。保留「（含税）」「（试行）」等事实限定。
const scene =
  /^(?:动作|提示音|分镜|镜头|特写|近景|中景|远景|全景|画外音|画面|转场|切换|切至|切到|运镜|推镜|拉镜|旁白|字幕|花字|配乐|背景音|音乐|音效|BGM|B-roll|SFX|🎥|🎬|⏱|camera\b)/i;
const cue =
  /^(?:主播|主持人|人物|稍微|缓慢|慢慢|轻轻|大声|快速|略微|略|先|这里)?(?:音量|语速|语调|语气|表情|神情|停顿|停\s*\d|稍停|停留|停一|静默|留白|轻声|压低|放慢|加快|重读|强调|微笑|笑|叹气|点头|摇头|抬手|抬头|低头|手势|双手|[左右]手|举起|拿起|放下|指向|看向|看镜头|直视|面向|面对|对着|深呼吸|吸气|挥手|摊手|皱眉|眨眼|鞠躬|pause\b|smile\b)/i;
const timeCode =
  /^(?:\d{1,2}:\d{2}(?::\d{2})?|\d+(?:\.\d+)?\s*(?:秒|s))\s*(?:[-~～—–至]\s*[\d:.]+(?:秒|s)?)?$|^\d+\s*[-~～—–至]\s*\d+\s*(?:秒|s)$/i;

function stripDirections(text: string) {
  // 逐层处理括号，内层可能另含时长或景别。限制层数，避免异常模型输出造成长循环。
  let value = text;
  for (let i = 0; i < 6; i++) {
    const previous = value;
    value = value.replace(/[（(【\[]([^（）()【】\[\]]*)[）)】\]]/g, (_all, inner: string) => {
      const note = inner.trim();
      return scene.test(note) ||
        cue.test(note) ||
        timeCode.test(note) ||
        /镜头|语气|停顿|音量|^第?\s*\d+\s*幕/.test(note)
        ? ''
        : note;
    });
    if (value === previous) break;
  }
  return value;
}

/** 仅用于逐字稿正文，原始模型回复和其他平台卡片保持原样。 */
export function cleanVoiceover(text: string): string {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .split('\n');
  const spoken: string[] = [];
  let column = -1;
  for (const line of lines) {
    let value = line.trim().replace(/^(?:>\s*)+/, '');
    if (/^(?:`{3,}|~{3,})\s*[\w-]*$|^[-*_=\s]{3,}$|^\[[^\]]+\]:\s*https?:/i.test(value)) continue;
    // 分镜表误入逐字稿时，最多取明确标注为口播的一列。
    if (/^\|.*\|$/.test(value)) {
      const cells = value.slice(1, -1).split('|');
      const header = cells.findIndex((cell) =>
        /^(?:纯净)?(?:口播(?:逐字稿|内容|稿)?|台词|旁白|逐字稿)$/.test(cell.replace(/[*\s]/g, '')),
      );
      if (header !== -1) {
        column = header;
        continue;
      }
      if (column < 0 || /^[\s:|\-]+$/.test(value)) continue;
      value = cells[column]?.trim() ?? '';
    } else {
      column = -1;
    }
    value = value
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\](?:\([^)]*\)|\[[^\]]*\])/g, '$1')
      .replace(/<\/?[a-zA-Z][^<>]*>/g, '')
      .replace(/^(?:[-+*•]\s+|\d+[.)、]\s+|#{1,6}\s*)/, '')
      .replace(/\\([#*_`~[\]])/g, '$1')
      .replace(/[#*_`]|~~/g, '')
      .trim();
    if (/^(?:【)?(?:纯净口播逐字稿|口播文案|口播稿|逐字稿)(?:】)?[：:]?$/.test(value)) continue;
    value = stripDirections(value)
      .trim()
      .replace(
        /^(?:\d{1,2}:\d\d|\d+\s*(?:秒|s)?)\s*[-~～—–至]\s*(?:\d{1,2}:\d\d|\d+\s*(?:秒|s))\s*[：:]?\s*/i,
        '',
      )
      .replace(/^\d{1,2}:\d{2}(?::\d{2})?(?:\s*[：:]\s*|\s+|$)/, '')
      .replace(/^(?:口播(?:稿|逐字稿)?|台词|旁白|画外音|主播)[：:]\s*/, '')
      .replace(/[ \t]+/g, ' ')
      .replace(/ +(?=[，。！？、；：])/g, '')
      .trim();
    if (!value || /^(?:镜头|画面|分镜|字幕|动作|音效|配乐|BGM)\s*\d*\s*[：:]/i.test(value)) continue;
    spoken.push(value);
  }
  return spoken.join('\n');
}

export function voiceoverCopy(text: string) {
  const content = cleanVoiceover(text);
  const charCount = countChineseAndWords(content);
  const estimatedSeconds = Math.round((charCount / 240) * 60);
  const toast =
    '✅ 已复制纯净口播稿（共 ' +
    charCount +
    ' 字 · 预计 ' +
    estimatedSeconds +
    ' 秒），可直接粘贴至视频号流水线';
  return { content, charCount, estimatedSeconds, toast };
}

/**
 * 将 AI 生成的 Markdown 文本自动拆解为右侧栏的独立结构化卡片，
 * 方便学员一键复制主文、评论区补刀、纯净口播逐字稿，并自动统计字数与口播时长。
 */
export function parseOutputToCards(markdownText: string): OutputCard[] {
  const text = markdownText.trim();
  if (!text) return [];

  const cards: OutputCard[] = [];

  // 保留既有三级标题契约，也识别单独成行、带括号或加粗的逐字稿标题。
  const headings = Array.from(
    text.matchAll(/^(?:###[ \t]+([^\n]+)|[#*【 \t]+纯净口播逐字稿[】*：: \t]*)$/gm),
  );
  const extractSection = (headingKeyword: string): string | null => {
    const index = headings.findIndex(
      (m) =>
        (m[1] ?? '纯净口播逐字稿')
          .trim()
          .replace(/[*【】]/g, '')
          .replace(/^🎬\s*/, '')
          .replace(/^(?:视频号)?纯净口播逐字稿\s*[（(][^）)]*[）)]$/, '纯净口播逐字稿')
          .replace(/\s*[:：#]+$/, '')
          .trim() === headingKeyword,
    );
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
  if (articleBody)
    cards.push({
      id: 'card-article-body',
      platform: 'ARTICLE',
      cardType: 'ARTICLE_BODY',
      title: '公众号正文',
      content: articleBody,
      charCount: countChineseAndWords(articleBody),
    });

  // 5. 视频号视觉与分镜
  const videoMeta = extractSection('视频号视觉与标签');
  const videoBoard = extractSection('视频号60秒分镜表');
  if (videoMeta)
    cards.push({
      id: 'card-video-meta',
      platform: 'VIDEO',
      cardType: 'VIDEO_META',
      title: '视频号视觉与标签',
      content: videoMeta,
      charCount: countChineseAndWords(videoMeta),
    });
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
  const { content, charCount, estimatedSeconds } = voiceoverCopy(
    extractSection('纯净口播逐字稿') ?? '',
  );
  if (content) {
    cards.push({
      id: 'card-video-clean',
      platform: 'VIDEO',
      cardType: 'VIDEO_CLEAN_VOICEOVER',
      title: '🎬 视频号纯净口播逐字稿（直连视频流水线）',
      content,
      charCount,
      estimatedSeconds,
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
  return (str.match(/\p{Unified_Ideograph}/gu) ?? []).length;
}

import { EntityMode, KnowledgeBaseDNA, KnowledgeBaseRecord } from '../types/workbench';

/**
 * 解析个人或企业 Markdown/TXT 知识库，自动识别主体类型，
 * 提取顶部 5 项核心 DNA，并执行企业 L1/L2 硬防火墙切片。
 */
export function parseKnowledgeBase(
  fileName: string,
  rawText: string,
  overrideMode?: EntityMode,
  useLegacyDefaults = true,
): Omit<KnowledgeBaseRecord, 'id' | 'isActive' | 'updatedAt'> {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();

  // 1. 自动识别个人 vs 企业知识库
  const hasPartitionHeadings = /^#{1,6}[ \t]+[^\n]*\bL\s*[123]\b[^\n]*$/im.test(normalized);
  const isEnterpriseDetected =
    overrideMode === 'ENTERPRISE' ||
    hasPartitionHeadings ||
    /企业知识库|企业官方说明书|企业\s*AI\s*极速挂载卡|L1-对外品宣/i.test(normalized);
  // Explicit enterprise markers cannot be downgraded by a caller's PERSONAL override.
  const entityType: EntityMode = isEnterpriseDetected ? 'ENTERPRISE' : 'PERSONAL';

  // 2. 提取 5 项核心 DNA（兼容个人与企业极速挂载卡字段）
  // 个人私有管理区的 DNA 也不得出现在工作区速览。
  const dnaSource = normalized.split(/^#{1,6}\s*私有管理库/m)[0];
  const extractField = (patterns: RegExp[], fallback: string): string => {
    for (const re of patterns) {
      const m = dnaSource.match(re);
      if (m && m[1] && m[1].trim() && !m[1].includes('<')) {
        return m[1].trim();
      }
    }
    return useLegacyDefaults ? fallback : '';
  };

  let dna: KnowledgeBaseDNA = {
    identity: extractField(
      [/\*\*身份与专业定位\*\*[：:]\s*(.+)/, /\*\*企业官方定位\*\*[：:]\s*(.+)/],
      entityType === 'ENTERPRISE' ? '企业级专业服务团队' : '行业实战派专业人士',
    ),
    coreAdvantage: extractField(
      [/\*\*核心业务与差异化(?:壁垒)?\*\*[：:]\s*(.+)/, /\*\*主力产品与服务\*\*[：:]\s*(.+)/],
      '聚焦业务真实痛点与可落地交付',
    ),
    targetAudience: extractField(
      [/\*\*核心目标客户画像\*\*[：:]\s*(.+)/, /\*\*目标受众画像\*\*[：:]\s*(.+)/],
      '企业决策者、业务负责人与核心职场骨干',
    ),
    toneAndStyle: extractField(
      [/\*\*品牌对外调性\*\*[：:]\s*(.+)/, /\*\*语言风格与口癖\*\*[：:]\s*(.+)/],
      '务实克制、短句为主、重真实案例与工时对比',
    ),
    forbiddenRules: extractField(
      [/\*\*对外宣传绝对红线与禁用词\*\*[：:]\s*(.+)/, /\*\*绝对禁区与禁用词\*\*[：:]\s*(.+)/],
      '严禁泄露未授权客户全称、严禁承诺保底涨粉/包获客/绝对第一',
    ),
  };

  // 3. L1 / L2 / L3 硬防火墙切片逻辑
  let l1PublicContent = normalized;
  let l2InternalContent = '';
  let blockedCharCount = 0;

  if (entityType === 'ENTERPRISE') {
    // Any heading that mentions L1/L2/L3 is treated as a partition boundary candidate.
    // Malformed levels, duplicate labels, or ambiguous ordering make the whole public slice empty.
    const headings = [...normalized.matchAll(/^(#{1,6})[ \t]+([^\n]+)$/gm)];
    const candidates = headings.flatMap((heading) => {
      const label = heading[2].match(
        /^(?:[一二三四五六七八九十〇零\d]+[、.．)）][ \t]*)?L\s*([123])\b/i,
      );
      if (!label) return [];
      const suffix = heading[2].slice(label.index! + label[0].length);
      return [
        {
          level: heading[1].length,
          kind: `L${label[1]}`,
          index: heading.index!,
          valid: /^\s*[-—：:]/.test(suffix),
        },
      ];
    });
    const marks = candidates.filter((mark) => mark.valid && mark.level === 2);
    const order = candidates.every((mark) => mark.valid && mark.level === 2)
      ? marks.map((m) => m.kind).join(',')
      : '';
    l1PublicContent = '';
    if (order === 'L1,L2,L3' || order === 'L1,L2' || order === 'L1,L3' || order === 'L1') {
      const first = marks[0];
      const next = marks[1];
      const end = next?.index ?? normalized.length;
      l1PublicContent = normalized.slice(first.index, end).trim();
      const l2 = marks.findIndex((m) => m.kind === 'L2');
      if (l2 >= 0)
        l2InternalContent = normalized
          .slice(marks[l2].index, marks[l2 + 1]?.index ?? normalized.length)
          .trim();
    }
    blockedCharCount = normalized.length - l1PublicContent.length;
    // No unreviewed header DNA sent to model; use neutral defaults for UI.
    dna = {
      identity: '企业公开资料',
      coreAdvantage: '待审核',
      targetAudience: '待审核',
      toneAndStyle: '务实克制',
      forbiddenRules: '仅使用审核通过的公开资料',
    };
  } else {
    const privMatch = normalized.match(/^#{1,6}\s*私有管理库[^\n]*/m);
    if (privMatch?.index !== undefined) {
      l1PublicContent = normalized.slice(0, privMatch.index).trim();
      blockedCharCount = normalized.length - l1PublicContent.length;
    }
  }

  const baseTitle = fileName.replace(/\.(md|txt|docx)$/i, '');

  return {
    name: baseTitle,
    fileName,
    entityType,
    rawContent: normalized,
    l1PublicContent,
    l2InternalContent,
    blockedCharCount,
    dna,
    reviewed: false,
  };
}

/**
 * 构建发送给 LLM 的安全上下文：
 * - 对外文案工作台：严格只注入 l1PublicContent，不拼接 l2InternalContent（仍需调用层隔离历史及审核）
 * - 企业高频办公 Skill（内部使用）：允许传入 l1PublicContent + l2InternalContent
 */
export function buildSafeContextForLLM(
  kb: KnowledgeBaseRecord | null | undefined,
  allowInternalL2: boolean = false,
): string {
  if (!kb) {
    return '【当前未挂载本地知识库】请仅基于用户输入素材进行创作，缺失具体数据处统一使用【请填入真实数据】占位，严禁编造。';
  }

  const blocks: string[] = [
    `【已挂载知识库（主体类型：${kb.entityType === 'ENTERPRISE' ? '企业官号' : '个人IP'}）】`,
    kb.l1PublicContent,
  ];

  if (allowInternalL2 && kb.entityType === 'ENTERPRISE' && kb.l2InternalContent) {
    blocks.push('\n【以下为企业 L2 对内业务底线（仅限本次内部助手分析参考，严禁对外公开）】');
    blocks.push(kb.l2InternalContent);
  }

  return blocks.join('\n\n');
}

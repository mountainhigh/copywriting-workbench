import type { EntityMode, KnowledgeBaseDNA, KnowledgeBaseRecord } from '../types/workbench';
import type { LocalDocument } from '../types/desktop';

type ParsedKnowledge = Omit<KnowledgeBaseRecord, 'id' | 'isActive' | 'updatedAt'>;
type Partition = { kind: string; index: number; modern: boolean; label: string };

const level = /(?:^|[^a-z0-9])l[\s:_/—-]*[123](?!\d)/i;
const unknownHeading = /^#.*l[\s:_/—-]*\d/i;
const privateLabel = /私有管理库|私有与敏感隔离区|隐私边界与不公开事项|待核实\s*[/／]\s*冲突项记录/;
const enterpriseLabel = /企业知识库|企业官方说明书|企业\s*AI\s*极速挂载卡|L1-对外品宣/i;

// Only exact second-level boundaries may release content. The more permissive
// detector below is for rejection only, never for promoting text into L1.
const legacyHeading =
  /^##[ \t]+(?:[一二三四五六七八九十〇零\d]+[、.．)）][ \t]*)?L[ \t]*([123])[ \t]*[-—：:][ \t]*(\S.*)$/i;
const modernHeading = /^##[ \t]+L([12])[ \t]+(对外创作可用区|私有与敏感隔离区)[ \t]*$/i;
const normalizeMarker = (line: string) =>
  line.normalize('NFKC').replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '');
const compactMarker = (line: string) => line.replace(/[*_\x60\s]/g, '');
const isolatedLabel = (label: string) =>
  /私有|敏感隔离|禁止外发|禁止发送|严禁对外/.test(compactMarker(normalizeMarker(label)));
const privatePartition = (mark: Partition) =>
  mark.kind === '3' || (mark.kind === '2' && (mark.modern || isolatedLabel(mark.label)));

// A file pasted directly into a prompt must not bypass the knowledge importer's
// hard boundary. Only the established enterprise L2 syntax permits opt-in.
export function containsIsolatedKnowledge(text: string) {
  const sensitive = /(?:^|[^a-z0-9])l[\s:_/—-]*[23](?!\d)/i;
  for (const line of text.split('\n')) {
    const probe = normalizeMarker(line);
    const compact = compactMarker(probe);
    if (privateLabel.test(compact)) return true;
    if (!sensitive.test(probe) && !sensitive.test(compact)) continue;
    const match = line.match(legacyHeading);
    if (
      !match ||
      match[1] !== '2' ||
      !/L2[ \t]*[-—：:]/i.test(line) ||
      level.test(normalizeMarker(match[2])) ||
      isolatedLabel(match[2])
    ) return true;
  }
  return false;
}

function partitions(text: string) {
  const marks: Partition[] = [];
  let mode: EntityMode | undefined;
  let index = 0;
  let invalid = false;
  let privateStart = -1;
  let alreadyPrivate = false;
  let fence = '';
  let mentionsInternal = false;
  for (const line of text.split('\n')) {
    const start = index;
    index += line.length + 1;
    const probe = normalizeMarker(line);
    const code = probe.match(/^\s{0,3}(\x60{3,}|~{3,})/)?.[1];
    if (code) {
      if (!fence) fence = code;
      else if (code.startsWith(fence)) fence = '';
    }
    const meta = probe.replace(/[*_]/g, '').trim().replace(/^[-+•]\s*/, '');
    if (/^主体类型\s*:/.test(meta)) {
      const value = meta.slice(meta.indexOf(':') + 1).replace(/\s/g, '').toUpperCase();
      if (mode || marks.length || fence || privateStart >= 0) invalid = true;
      if (value === '个人IP') mode = 'PERSONAL';
      else if (value === '企业官号') mode = 'ENTERPRISE';
      else invalid = true;
      continue;
    }
    if (/^#{1,6}[ \t]*私有管理库/.test(line)) {
      if (privateStart >= 0 || fence || marks.length) invalid = true;
      privateStart = start;
      alreadyPrivate = true;
      continue;
    }
    const modern = line.match(modernHeading);
    const boundary = modern || line.match(legacyHeading);
    if (boundary) {
      const [, kind, label] = boundary;
      if (fence || privateStart >= 0 || level.test(normalizeMarker(label))) invalid = true;
      if (modern && (kind === '1') !== (label === '对外创作可用区')) invalid = true;
      if (kind === '1' && (isolatedLabel(label) || /仅内部|对内业务/.test(label))) invalid = true;
      const mark = { kind, index: start, modern: !!modern, label };
      alreadyPrivate = privatePartition(mark);
      marks.push(mark);
      continue;
    }
    const compact = compactMarker(probe);
    const suspicious = level.test(probe) || level.test(compact) || unknownHeading.test(compact) ||
      (!alreadyPrivate && privateLabel.test(compact)) || /(?:^|#)对外创作可用区/.test(compact);
    if (!suspicious) continue;
    // Legacy titles can describe the firewall above the first real partition.
    // They must never cause an unpartitioned document to become public.
    if (!marks.length && /^#[ \t]+/.test(line) && enterpriseLabel.test(probe)) {
      mentionsInternal = true;
    } else invalid = true;
  }
  const order = marks.map((m) => m.kind).join('');
  if (marks.length && !['1', '12', '13', '123'].includes(order)) invalid = true;
  if (!marks.length && mentionsInternal) invalid = true;
  return { marks, mode, privateStart, invalid };
}

function extractDNA(source: string, enterprise: boolean, defaults: boolean): KnowledgeBaseDNA {
  const fields = new Map<string, string>();
  for (const line of source.split('\n')) {
    const field = line.replace(/^\s*(?:[-+*•]\s+)?/, '').replace(/\*\*/g, '').match(/^([^:：]{1,40})[：:]\s*(.+)$/);
    if (!field) continue;
    const name = field[1].trim();
    const value = field[2].trim();
    if (value && !value.includes('<') && !fields.has(name)) fields.set(name, value);
  }
  const read = (names: string[], personal: string, company: string) => {
    for (const name of names) if (fields.has(name)) return fields.get(name)!;
    return defaults ? (enterprise ? company : personal) : '';
  };
  return {
    identity: read(['身份与核心业务', '核心定位', '身份与专业定位', '企业官方定位'],
      '行业实战派专业人士', '企业公开资料'),
    coreAdvantage: read(['本人观点', '差异化与代表观点', '核心业务与差异化', '核心业务与差异化壁垒', '主力产品与服务'],
      '聚焦业务真实痛点与可落地交付', '待审核'),
    targetAudience: read(['目标受众', '目标受众与核心痛点', '核心目标客户画像', '目标受众画像'],
      '企业决策者、业务负责人与核心职场骨干', '待审核'),
    toneAndStyle: read(['表达规则', '风格与口癖规则', '品牌对外调性', '语言风格与口癖'],
      '务实克制、短句为主、重真实案例与工时对比', '务实克制'),
    forbiddenRules: read(['禁词及反例', '禁词表与反例黑名单', '对外宣传绝对红线与禁用词', '绝对禁区与禁用词'],
      '严禁泄露未授权客户全称、严禁承诺保底涨粉/包获客/绝对第一', '仅使用审核通过的公开资料'),
  };
}

export function parseKnowledgeBase(
  fileName: string,
  rawText: string,
  overrideMode?: EntityMode,
  useLegacyDefaults = true,
): ParsedKnowledge {
  const normalized = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  const { mode, marks, privateStart, invalid } = partitions(normalized);
  const [first, second, third] = marks;
  const legacyEnterprise =
    normalized.split('\n').some((line) => /^#{1,2}[ \t]+/.test(line) && enterpriseLabel.test(line)) ||
    (first && !first.modern);
  const detectedMode = mode || (legacyEnterprise ? 'ENTERPRISE' : undefined);
  const entityType = detectedMode || overrideMode || 'PERSONAL';
  let l1PublicContent = '';
  let l2InternalContent = '';
  let blockedCharCount = normalized.length;
  let requiresFullTextConfirmation = false;

  if (!invalid && first) {
    const section = normalized.slice(first.index, second?.index).trim();
    if (section.includes('\n')) {
      l1PublicContent = section;
      // The classroom file's L2 is private even for enterprise internal tools.
      if (entityType === 'ENTERPRISE' && second?.kind === '2' && !privatePartition(second)) {
        l2InternalContent = normalized.slice(second.index, third?.index).trim();
      }
      blockedCharCount = second ? normalized.length - second.index : 0;
    }
  } else if (!invalid && !first) {
    const plainText = /\.(md|txt)$/i.test(fileName);
    if (privateStart >= 0 && entityType === 'PERSONAL') {
      l1PublicContent = normalized.slice(0, privateStart).trim();
    } else if (privateStart < 0 && (!legacyEnterprise || mode) && (plainText || entityType === 'PERSONAL')) {
      l1PublicContent = normalized;
      requiresFullTextConfirmation = plainText && !!normalized;
    }
    blockedCharCount = normalized.length - l1PublicContent.length;
  }

  return {
    name: fileName.replace(/\.(md|txt|docx)$/i, ''),
    fileName,
    entityType,
    detectedMode,
    requiresFullTextConfirmation,
    rawContent: normalized,
    l1PublicContent,
    l2InternalContent,
    blockedCharCount,
    dna: extractDNA(l1PublicContent, entityType === 'ENTERPRISE',
      useLegacyDefaults && !!l1PublicContent && !first?.modern && !mode),
    reviewed: false,
  };
}

export function assertKnowledgeImport(parsed: ParsedKnowledge, doc: LocalDocument, saving: boolean) {
  if (!parsed.l1PublicContent.trim() || /私有管理库.*完整访谈档案/.test(doc.text))
    throw Error('没有可安全导入的公开内容，请核对主体、L1 / L2 / L3 标题和顺序。完整访谈档案不能挂载');
  if (saving && parsed.requiresFullTextConfirmation && doc.confirmFullText !== true)
    throw Error('请先明确勾选确认全文可公开，再保存此版本的知识库');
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
    const parsed = parseKnowledgeBase(kb.fileName, kb.rawContent, kb.entityType);
    if (parsed.entityType !== kb.entityType || parsed.l2InternalContent !== kb.l2InternalContent)
      throw Error('内部区域已变化，请重新审核知识库');
    blocks.push('\n【以下为企业 L2 对内业务底线（仅限本次内部助手分析参考，严禁对外公开）】');
    blocks.push(kb.l2InternalContent);
  }

  return blocks.join('\n\n');
}

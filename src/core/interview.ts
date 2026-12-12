import type { KnowledgeBaseDNA, KnowledgeBaseRecord } from '../types/workbench';
import type { BaseRow } from '../types/creative';

export const dnaLabels: Record<keyof KnowledgeBaseDNA, string> = {
  identity: '身份与专业定位',
  coreAdvantage: '核心业务与差异化',
  targetAudience: '目标受众画像',
  toneAndStyle: '语言风格与口癖',
  forbiddenRules: '绝对禁区与禁用词',
};

export const questions = [
  ['identity', '身份定位', '你现在的职业是什么？主要在哪个领域工作？'],
  ['coreAdvantage', '业务能力', '你擅长什么？实际做过哪些工作？'],
  ['targetAudience', '目标受众', '你希望自己的内容影响或帮助哪些人？'],
  ['goal', '创作目的', '你希望通过内容实现什么目标？'],
  ['stories', '经历案例', '有哪些愿意分享的真实经历或观点？'],
  ['toneAndStyle', '表达风格', '你喜欢怎样表达？有哪些不喜欢的说法？'],
  ['examples', '作品样例', '可以提供 1–3 段自己的作品吗？可跳过。'],
  ['private', '公开边界', '哪些信息不可对外使用或交给外部模型？'],
] as const;

export type StyleDraft = { name: string; rules: string[]; avoid: string[] };
export type OrganizedProfile = {
  profile: KnowledgeBaseDNA;
  facts: string[];
  preferences: string[];
  missing: string[];
};

export type InterviewAnswer = {
  questionId: string;
  text: string;
  recorded?: string;
  confirmed: boolean;
  visibility: 'APPROVED_EXTERNAL' | 'LOCAL_ONLY';
};
export interface InterviewRecord extends BaseRow {
  status: 'DRAFT' | 'REVIEW' | 'COMPLETE';
  baseRevision?: number;
  baseKbId?: string;
  kbId?: string;
  kbRevision?: number;
  step: number;
  answers: InterviewAnswer[];
  followupCount: number;
  followups: Array<{ question: string; reason: string }>;
  reviewRevision: number;
  suggestions?: OrganizedProfile;
}

const publicIds = new Set<string>([
  ...questions.map((q) => q[0]).filter((id) => id !== 'private'),
  'forbiddenRules',
  'imported',
  'followup1',
  'followup2',
  'followup3',
  ...Array.from({ length: 20 }, (_, i) => ['fact' + i, 'preference' + i]).flat(),
]);

export function approvedAnswers(answers: InterviewAnswer[]) {
  return answers
    .filter(
      (a) =>
        publicIds.has(a.questionId) &&
        a.confirmed === true &&
        a.visibility === 'APPROVED_EXTERNAL' &&
        typeof a.text === 'string' &&
        a.text.trim()
    )
    .map(({ questionId, text }) => ({ questionId, text: text.trim() }));
}

export function editAnswer(questionId: string, text: string, recorded?: string): InterviewAnswer {
  return { questionId, text, recorded, confirmed: false, visibility: 'LOCAL_ONLY' };
}

export function initialAnswers(base?: KnowledgeBaseRecord) {
  const answers = questions.map(([id]) => editAnswer(id, ''));
  answers.push(editAnswer('forbiddenRules', ''));
  if (!base) return answers;
  if (base.entityType !== 'PERSONAL' || !base.reviewed || !base.l1PublicContent)
    throw new Error('请选择已审核的个人知识库。');
  // 只读取公开切片。旧库的 dna 可能含解析器填入的默认文案，不能作为用户事实。
  const other: string[] = [];
  for (const line of base.l1PublicContent.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:-\s*)?\*\*(.+?)\*\*[：:]\s*(.+)$/);
    const id = match && Object.entries(dnaLabels).find(([, title]) => title === match[1])?.[0];
    const target = answers.find((a) => a.questionId === id);
    if (match && target && !target.text) {
      if (match[2].trim() !== '待补充') target.text = match[2].trim();
    } else if (
      !/^# 个人创作知识库$|^## [一二三]、(AI 极速挂载卡（核心 DNA）|公开经历与观点|公开表达样例)$/.test(
        line
      )
    ) {
      other.push(line);
    }
  }
  const extras = other.join('\n').trim();
  if (extras) answers.push(editAnswer('imported', extras));
  return answers;
}

export function answerTitle(id: string, record: InterviewRecord): string {
  if (id === 'forbiddenRules') return '可公开的禁用词或表达红线';
  if (id === 'imported') return '原知识库的其他公开资料';
  if (id.startsWith('followup'))
    return record.followups[Number(id.slice(8)) - 1]?.question ?? '补充回答';
  if (id.startsWith('fact')) return '整理后的事实';
  if (id.startsWith('preference')) return '整理后的偏好';
  return questions.find((q) => q[0] === id)?.[1] ?? '其他';
}

export function publicMarkdown(answers: InterviewAnswer[]): string {
  const allowed = approvedAnswers(answers);
  if (!allowed.length) return '';
  const lines = ['# 个人创作知识库', '', '## 一、AI 极速挂载卡（核心 DNA）'];
  for (const [id, label] of Object.entries(dnaLabels)) {
    const field = allowed.find((a) => a.questionId === id)?.text || '待补充';
    // Keep a single field on one line so another DNA label cannot be injected.
    lines.push(
      '- **' +
        label +
        '**：' +
        field.replace(/\r?\n/g, ' ').replace(/</g, '＜').replace(/\*\*/g, '＊＊')
    );
  }
  const extra = allowed.filter((a) => !(a.questionId in dnaLabels) && a.questionId !== 'examples');
  if (extra.length) {
    lines.push('', '## 二、公开经历与观点');
    for (const a of extra) {
      const label =
        a.questionId === 'goal'
          ? '创作目的：'
          : a.questionId.startsWith('preference')
            ? '表达偏好：'
            : '';
      lines.push('- ' + label + a.text.replace(/\r?\n/g, '\n  '));
    }
  }
  const examples = allowed.find((a) => a.questionId === 'examples');
  if (examples)
    lines.push('', '## 三、公开表达样例', '> ' + examples.text.replace(/\r?\n/g, '\n> '));
  return lines.join('\n') + '\n';
}

export function privateMarkdown(record: InterviewRecord): string {
  const lines = [
    '## 私有管理库 · 完整访谈档案（仅本地，禁止挂载）',
    '包含未授权外发的信息，请妥善保管。',
  ];
  const allowed = new Set(approvedAnswers(record.answers).map((a) => a.questionId));
  for (const answer of record.answers) {
    lines.push(
      '### ' + answerTitle(answer.questionId, record),
      allowed.has(answer.questionId) ? '允许外发用于创作' : '仅本地',
      answer.text || '待补充'
    );
    if (answer.recorded && answer.recorded !== answer.text)
      lines.push('原回答：' + answer.recorded);
  }
  return lines.join('\n\n') + '\n';
}

export function styleFromAnswers(answers: InterviewAnswer[]): StyleDraft {
  const allowed = new Map(approvedAnswers(answers).map((a) => [a.questionId, a.text]));
  const rules = [
    '使用第一人称，区分亲身经历和个人观点。',
    '先写具体问题，再写自己的做法与判断。',
    '结尾留一个读者可以直接回答的问题。',
  ];
  for (const [id, label] of Object.entries(dnaLabels)) {
    if (id !== 'forbiddenRules' && allowed.has(id))
      rules.push(label + '：' + allowed.get(id)!.replace(/\r?\n/g, ' '));
  }
  return {
    name: '个人表达规则',
    rules,
    avoid: [allowed.get('forbiddenRules') || '不编造事实、效果或资历。'],
  };
}

export function skillMarkdown(style: StyleDraft): string {
  const name = style.name.trim().replace(/[\r\n\u0085\u2028\u2029]+/g, ' ');
  const lines = (items: string[]) =>
    items.map((s) => '- ' + s.trim().replace(/\r?\n/g, ' ')).join('\n');
  return (
    [
      '---\nname: ' +
        JSON.stringify(name) +
        '\ndescription: 根据已审核的个人定位和表达习惯撰写中文内容\n---',
      '# ' + name,
      '## 输入',
      '用户确认可公开的素材、目标读者、发布平台与创作目的。',
      '## 任务流程',
      '1. 核对事实与缺失信息，只使用本次获准的资料。',
      '2. 依据下列表达规则拟稿，结合目标平台调整篇幅和结构。',
      '3. 逐条检查公开边界与禁用词，保留需要作者确认的事实。',
      '## 表达规则',
      lines(style.rules),
      '## 输出',
      '交付适合指定平台的中文文稿，另列待核实信息，供作者审核。',
      '## 禁止事项',
      '- 不得虚构经历、客户、数字或资质，不披露未获授权的信息，不自动发布。',
      lines(style.avoid),
    ]
      .join('\n\n')
      .trimEnd() + '\n'
  );
}

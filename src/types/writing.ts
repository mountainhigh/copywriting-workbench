import type { DraftAsset } from './workbench';
import type { Topic, Strategy, PlanEntry } from './creative';
import type { SourceItem } from '../core/sources';
export const stages = {
  PLAN: '策划',
  WRITE: '正文',
  REVIEW: '审稿',
  PUBLISH_KIT: '发布材料',
  STYLE: '表达规则',
};
export type Use = keyof typeof stages;
export const outputs = {
  body: '正文',
  title: '标题',
  summary: '发布说明',
  tags: '标签',
  cover: '封面',
  comment: '置顶评论',
  notes: '来源说明',
  storyboard: '分镜',
};
export type Field = keyof typeof outputs;
export const platforms = { VIDEO: '视频号', ARTICLE: '公众号', MOMENTS: '朋友圈' };
export type Platform = keyof typeof platforms;
export const checks = {
  manualReview: '人工审稿',
  sourceReview: '核验出处',
  independentReview: '独立审稿',
  interaction: '互动设计',
};
export type Check = keyof typeof checks;
export const claimTypes = ['事实', '转述', '推断', '示意', '争议'] as const;
export type Claim = {
  text: string;
  kind: (typeof claimTypes)[number];
  refIds: string[];
  note: string;
  key: boolean;
};
export type Dimension = { id: string; label: string; min: number; max: number };
export type Rubric = {
  dimensions: Dimension[];
  totalMin: number;
  caps: { condition: 'UNRESOLVED_KEY_CLAIM'; dimension: string; max: number }[];
};
export type Template = {
  platform: Platform;
  count: null | {
    method: 'NON_WHITESPACE' | 'HAN';
    min: number;
    max: number;
    hard: boolean;
    speed: null | [number, number];
  };
  opening: {
    candidates: number;
    requiredMechanisms: string[];
    allowUserChoice: boolean;
    rubric: Rubric | null;
  };
  evidence: { requireKeyClaims: boolean };
  checks: Check[];
  output: Field[];
};
export type Opening = {
  text: string;
  mechanism: string;
  bridge: string;
  risk: string;
  scores: { id: string; score: number; reason: string }[];
};
export type ReviewIssue = {
  checkId: string;
  quote: string;
  reason: string;
  suggestion: string;
  severity: 'BLOCK' | 'ADVICE';
};
export type Working = {
  title: string;
  body: string;
  brief: string;
  structure: string;
  voice: string;
  series: string;
  workNo: string;
  templateId: string;
  platform: Platform;
  delivery: 'PLAN' | 'BODY' | 'FULL';
  readTitle: boolean;
  topicIds: string[];
  planId: string;
  materialIds: string[];
  strategyIds: string[];
  sourceIds: string[];
  openings: Opening[];
  chosen: number;
  supplied: boolean;
  claims: Claim[];
  attachments: Partial<Record<Field, string>>;
  signature: string;
};
export type Identity = {
  id: string;
  workspaceId: string;
  revision: number;
  createdAt: number;
  updatedAt: number;
};
export type Material = Identity & {
  kind: string;
  title: string;
  text: string;
  sourceHash: string;
  sourceSetId?: string;
  docId?: string;
  targetId?: string;
  sourceState: string;
  restricted: boolean;
  locators?: { start: number; end: number; heading: string };
};
export const profileFields = {
  identity: '身份',
  value: '价值',
  audience: '受众',
  tone: '语气',
  boundary: '禁区',
  voice: '人称',
  platform: '主要平台',
  template: '默认稿型',
  signature: '品牌收束语',
};
export interface Definition {
  kind: 'PROFILE' | 'RULE' | 'TEMPLATE' | 'METHOD';
  name: string;
  message: string;
  avoid: string;
  stages: Use[];
  platform: Platform | 'ALL';
  templateId: string;
  constraint: 'PROMPT' | 'HUMAN' | 'REQUIRED' | 'FORBID';
  sourceId: string;
  excerpt: string;
  field: keyof typeof profileFields;
  template: Template | null;
}
export type Rule = Identity & Definition & { ruleKey: string; version: number };
export type Work = DraftAsset &
  Identity & {
    workId: string;
    revisionNo: number;
    editorialState?: string;
    imported?: boolean;
    materialId?: string;
    hidden?: boolean;
    parentDraftId?: string;
    series?: string;
    seriesKey?: string;
    workNo?: string;
    workingState?: Working;
    format?: Template;
    attachments?: Working['attachments'];
    evidence?: Claim[];
    ruleSnapshot?: Rule[];
    inputDigest?: string;
    publicationState?: string;
    countPolicy?: string;
  };
export type Relation = Identity & {
  workId: string;
  topicId: string;
  relation: string;
  confirmedAt: number;
  changes?: { at: number; relation: string }[];
};
export type Pub = Identity & {
  workId: string;
  draftId?: string;
  platform: string;
  occurredAt?: string;
  url?: string;
  supersedesId?: string;
  origin: string;
  recordedAt: number;
  checkedMedia?: string;
  actualDuration?: number;
};
export type Catalog = {
  projectMaterials: Material[];
  projectRules: Rule[];
  draftAssets: Work[];
  topicItems: (Topic & { materialId?: string; kind?: string; series?: string; externalNo?: string })[];
  planEntries: PlanEntry[];
  writingStrategies: Strategy[];
  sourceItems: SourceItem[];
  workTopics: Relation[];
  publicationFacts: Pub[];
};
export type Grant = {
  digest: string;
  uses: Use[];
  at: number;
  excerpt: string;
  sourceDigest?: string;
  reason?: string;
  origin?: 'manual' | 'directory';
};
export type Report = {
  errors: string[];
  warnings: string[];
  checks: string[];
  done: string[];
  issues: ReviewIssue[];
  duplicates: Duplicate[];
  inputDigest: string;
};
export type Duplicate = {
  id: string;
  title: string;
  kind: string;
  left: number;
  right: number;
  fragment: string;
};
export type Snapshot = Catalog & {
  grants: Record<string, Grant>;
  activeRules: Rule[];
  currentRules: Rule[];
  workspaceId: string;
};

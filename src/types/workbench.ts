export type EntityMode = 'PERSONAL' | 'ENTERPRISE';

export type ContentPlatformMode =
  | 'ALL_IN_ONE' // 一键三端联动（默认）
  | 'MOMENTS' // 朋友圈（3角度）
  | 'ARTICLE' // 公众号长文
  | 'VIDEO'; // 视频号（60s脚本 + 纯口播稿）

export type EnterpriseSkillId =
  | 'MEETING_ACTION' // Skill 1: 决策待办拆解官
  | 'CONTRACT_AUDIT' // Skill 2: 商业避坑初审官
  | 'PROPOSAL_ADVISOR'; // Skill 3: 客户背调与商业提案参谋

export type DraftStatus = 'DRAFT' | 'PUBLISHED';

export interface KnowledgeBaseDNA {
  identity: string; // 身份/企业官方定位
  coreAdvantage: string; // 核心业务与差异化壁垒
  targetAudience: string; // 目标受众画像
  toneAndStyle: string; // 语言风格与口癖/调性
  forbiddenRules: string; // 绝对禁区与禁用词
}

export interface KnowledgeBaseRecord {
  workspaceId?: string;
  id: string;
  name: string;
  fileName: string;
  entityType: EntityMode;
  rawContent: string;
  l1PublicContent: string; // 对外可用安全区（企业模式仅发送此字段给LLM）
  l2InternalContent: string; // 企业内部业务区（仅企业高频Skill可用，严禁用于对外文案）
  detectedMode?: EntityMode; // 仅文档明示或旧版企业特征命中时设置
  requiresFullTextConfirmation?: boolean; // 未分区的 MD/TXT 必须单独确认全文可公开
  blockedCharCount: number; // 物理拦截的敏感/L2字符数
  reviewed: boolean; // 仅主进程保存的知识库可作为已审核 L1 来源
  dna: KnowledgeBaseDNA;
  isActive: boolean;
  updatedAt: number;
}

export interface OutputCard {
  id: string;
  platform: 'MOMENTS' | 'ARTICLE' | 'VIDEO' | 'META';
  cardType:
    | 'MOMENTS_MAIN'
    | 'MOMENTS_COMMENT'
    | 'MOMENTS_PHOTO'
    | 'ARTICLE_TITLES'
    | 'ARTICLE_BODY'
    | 'VIDEO_META'
    | 'VIDEO_STORYBOARD'
    | 'VIDEO_CLEAN_VOICEOVER'
    | 'RAW_FALLBACK';
  title: string;
  content: string;
  charCount: number;
  estimatedSeconds?: number; // 仅视频号纯口播稿计算（按240字/分钟）
}

export interface ChatMessage {
  workspaceId?: string;
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  cards?: OutputCard[];
  createdAt: number;
}

export interface ChatSession {
  workspaceId?: string;
  originPlanEntryId?: string;
  originTopicId?: string;
  sourceRefs?: string[];
  strategyRefs?: string[];
  id: string;
  title: string;
  entityMode: EntityMode;
  platformMode: ContentPlatformMode;
  kbId?: string;
  updatedAt: number;
}

export interface DraftAsset {
  workspaceId?: string;
  hidden?: boolean;
  imported?: boolean;
  materialId?: string;
  editorialState?: string;
  workId?: string;
  revisionNo?: number;
  publicationState?: string;
  originPlanEntryId?: string;
  originSessionId?: string;
  originTopicId?: string;
  id: string;
  title: string;
  platform: 'MOMENTS' | 'ARTICLE' | 'VIDEO' | 'ALL_IN_ONE';
  entityType: EntityMode;
  content: string;
  commentHook?: string; // 朋友圈评论区补刀
  cleanVoiceover?: string; // 视频号纯净口播稿
  status: DraftStatus;
  isStarred: boolean;
  charCount: number;
  updatedAt: number;
}

export interface InspirationItem {
  workspaceId?: string;
  entityMode?: EntityMode;
  id: string;
  text: string;
  isConverted: boolean;
  createdAt: number;
}

export interface AppSettings {
  apiBaseUrl: string;
  apiKey: string; // 仅供受信任请求层临时使用，不持久化到渲染进程
  modelName: string;
  globalShortcut: string;
  minimizeToTray: boolean;
}

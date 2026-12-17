import type { EntityMode, KnowledgeBaseRecord, ContentPlatformMode } from './workbench';
import type { LocalDocument } from './desktop';
import type { InterviewRecord } from '../core/interview';
import type { SourceItem } from '../core/sources';
import type { Scope } from '../core/project';

export interface BaseRow {
  id: string;
  workspaceId: string;
  entityMode: EntityMode;
  createdAt: number;
  updatedAt: number;
  revision?: number;
}
export interface Revision {
  kbId?: string;
  kbRevision?: number;
}
export interface Strategy extends BaseRow, Revision {
  kind: 'PERSONAL_STYLE' | 'CONTENT_METHOD';
  name: string;
  rules: string[];
  avoid: string[];
  sourceAnalysisId?: string;
  isEnabled: boolean;
  revision: number;
}
export interface Topic extends BaseRow, Revision {
  kind?: 'IMPORTED' | 'MANUAL' | 'AI' | 'LEGACY';
  generationBatchId?: string;
  edited?: boolean;
  materialId?: string;
  externalNo?: string;
  originKey?: string;
  series?: string;
  tags?: string[];
  sourceProgress?: string;
  title: string;
  angle: string;
  audience: string;
  value: string;
  reason: string;
  missingFacts: string[];
  platformMode: ContentPlatformMode;
  goal: string;
  sourceIds: string[];
  strategyIds: string[];
  status: 'NEW' | 'SAVED' | 'ARCHIVED';
  sessionId?: string;
  draftAssetId?: string;
}
export interface ContentAnalysis extends BaseRow {
  inputTitle?: string;
  inputText: string;
  inputUrl?: string;
  userMetrics?: string;
  sections: { name: string; observation: string; method: string }[];
  reuseRules: string[];
  avoid: string[];
  warnings: string[];
  strategyId?: string;
  status: 'ANALYZED' | 'SAVED';
}
export interface CreationPlan extends BaseRow {
  startDate: string;
  frequency: number;
  goal: string;
  platformMode: ContentPlatformMode;
  status: 'ACTIVE' | 'ARCHIVED';
  preference?: string;
  strategyIds: string[];
}
export interface PlanEntry extends BaseRow, Revision {
  workId?: string;
  parentMaterialIds?: string[];
  parentGrantDigests?: Record<string, string>;
  planId: string;
  date: string;
  title: string;
  platformMode: ContentPlatformMode;
  goal: string;
  topicId?: string;
  sourceIds: string[];
  strategyIds: string[];
  status: 'TODO' | 'DRAFTED' | 'PUBLISHED' | 'SKIPPED';
  draftAssetId?: string;
  sessionId?: string;
}
export type CreativeRows = {
  kbInterviews: InterviewRecord[];
  sourceItems: SourceItem[];
  topicItems: Topic[];
  writingStrategies: Strategy[];
  contentAnalyses: ContentAnalysis[];
  creationPlans: CreationPlan[];
  planEntries: PlanEntry[];
};
export type Page =
  | 'project'
  | 'writing'
  | 'home'
  | 'studio'
  | 'library'
  | 'skills'
  | 'topics'
  | 'discovery'
  | 'analysis'
  | 'plan'
  | 'interview'
  | 'strategies';
export interface CreativeContext {
  classroom: boolean;
  onProjectWrite?: (topicId: string, planEntryId?: string) => void;
  mode: EntityMode;
  kb: KnowledgeBaseRecord | null;
  rows: CreativeRows;
  busy: boolean;
  enabled: boolean;
  selected: string[];
  select(ids: string[]): void;
  run(task: string, input: Record<string, unknown>): Promise<any>;
  mount(doc: LocalDocument): Promise<KnowledgeBaseRecord>;
  exportMd(name: string, text: string): Promise<void>;
  refresh(): Promise<void>;
  toast(msg: string): void;
  go(page: Page | 'settings'): void;
  start(item: PlanEntry | Topic): Promise<void>;
}
export interface TaskRequest extends Revision {
  scope?: Scope;
  task: string;
  requestId: string;
  mode: EntityMode;
  input: Record<string, unknown>;
}

import type { BaseRow, CreativeContext, CreativeRows, Topic, PlanEntry } from '../types/creative';
import type { EntityMode } from '../types/workbench';
import { workspace, type Scope } from './project';
export { workspace };

export function belongsTo(row: Pick<BaseRow, 'workspaceId' | 'entityMode'> | undefined, scope: Scope) {
  return !!row && row.entityMode === scope.entityMode && row.workspaceId === scope.workspaceId;
}

export function canSchedule(t: Topic) {
  return t.status !== 'ARCHIVED' && (t.kind === 'IMPORTED' ? !!t.materialId : t.status === 'SAVED');
}

// Never unfold imported data (including model paraphrases) into a free-form draft.
export function beginWriting(ctx: CreativeContext, item: PlanEntry | Topic, useProject = false) {
  if (!ctx.enabled || ctx.busy || !belongs(item, ctx.mode)) return;
  const plan = 'planId' in item ? item : undefined;
  const topic = 'angle' in item ? item : ctx.rows.topicItems.find((t) => t.id === item.topicId);
  if ((plan?.topicId && !topic) || (topic && !belongs(topic, ctx.mode))) {
    return ctx.toast('选题已变化，请重新选择');
  }
  if (
    useProject ||
    topic?.kind === 'IMPORTED' ||
    topic?.materialId ||
    plan?.parentMaterialIds?.length
  ) {
    if (!ctx.onProjectWrite || ctx.mode !== 'PERSONAL') return ctx.toast('请从当前个人项目进入创作');
    return ctx.onProjectWrite(topic?.id ?? '', plan?.id);
  }
  return ctx.start(item);
}

// A failed or cancelled generation never calls this helper. The caller archives
// the resulting IDs and inserts the new batch in the same write transaction.
export function replaceableTopics(rows: Topic[], referenced: Set<string>, scope: Scope) {
  const candidates = rows.filter(
    (t) => belongsTo(t, scope) && t.kind === 'AI' && !!t.generationBatchId,
  );
  const latest = candidates.reduce((at, t) => Math.max(at, t.createdAt), -1);
  const batches = new Set(
    candidates.filter((t) => t.createdAt === latest).map((t) => t.generationBatchId),
  );
  if (batches.size !== 1) return [];
  return candidates.filter(
    (t) =>
      batches.has(t.generationBatchId) &&
      t.status === 'NEW' &&
      !t.edited &&
      !t.sessionId &&
      !t.draftAssetId &&
      !referenced.has(t.id),
  );
}
export function baseRow(entityMode: EntityMode): BaseRow {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    entityMode,
    workspaceId: workspace(entityMode),
    createdAt: now,
    updatedAt: now,
    revision: 1,
  };
}
export const belongs = (row: BaseRow, mode: EntityMode) =>
  row?.entityMode === mode && row.workspaceId === workspace(mode);
export const emptyRows: CreativeRows = {
  kbInterviews: [],
  sourceItems: [],
  topicItems: [],
  writingStrategies: [],
  contentAnalyses: [],
  creationPlans: [],
  planEntries: [],
};
export const platformNames = {
  MOMENTS: '朋友圈',
  ARTICLE: '公众号',
  VIDEO: '视频号',
  ALL_IN_ONE: '三端联动',
} as const;

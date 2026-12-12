import type { BaseRow, CreativeRows } from '../types/creative';
import type { EntityMode } from '../types/workbench';
export const workspace = (mode: EntityMode) => 'local-' + mode.toLowerCase();
export function baseRow(entityMode: EntityMode): BaseRow {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    entityMode,
    workspaceId: workspace(entityMode),
    createdAt: now,
    updatedAt: now,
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

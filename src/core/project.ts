import type { EntityMode } from '../types/workbench';

export type Scope = { entityMode: EntityMode; workspaceId: string; epoch: string };
export type Project = {
  id: string;
  entityMode: EntityMode;
  displayName: string;
  nameKey: string;
  revision: number;
  createdAt: number;
  updatedAt: number;
};
export const defaultId = (mode: EntityMode) => 'local-' + mode.toLowerCase();
export function defaults(): Project[] {
  return (['PERSONAL', 'ENTERPRISE'] as const).map((entityMode) => {
    const displayName = entityMode === 'PERSONAL' ? '默认个人项目' : '企业工作区';
    return {
      id: defaultId(entityMode),
      entityMode,
      displayName,
      nameKey: displayName,
      revision: 1,
      createdAt: 0,
      updatedAt: 0,
    };
  });
}
export function projectName(name: unknown) {
  if (typeof name !== 'string' || /[\x00-\x1f\x7f]/.test(name)) throw Error('项目名称无效');
  const displayName = name.normalize('NFC').trim();
  if (!displayName || Array.from(displayName).length > 32) throw Error('请输入 1 至 32 个字的项目名称');
  return { displayName, nameKey: displayName.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ') };
}
let active: Scope = { entityMode: 'PERSONAL', workspaceId: 'local-personal', epoch: 'initial' };
export const currentScope = () => active;
export function enterScope(next: Scope) {
  active = Object.freeze({ ...next });
}
export function workspace(mode: EntityMode) {
  return mode === active.entityMode ? active.workspaceId : defaultId(mode);
}
export function assertCurrent(scope: Scope) {
  if (
    !scope ||
    scope.epoch !== active.epoch ||
    scope.workspaceId !== active.workspaceId ||
    scope.entityMode !== active.entityMode
  )
    throw Error('项目已切换，请重新操作');
}
const guards = new Set<() => boolean>();
export function registerLeaveGuard(fn: () => boolean) {
  guards.add(fn);
  return () => {
    guards.delete(fn);
  };
}
export const canLeave = () => Array.from(guards).every((check) => check());
export const extraStores = [
  'workspaces',
  'projectMaterials',
  'projectRules',
  'importBatches',
  'operationReceipts',
  'publicationFacts',
  'workTopics',
] as const;
export const originalStores = [
  'knowledgeBases',
  'sessions',
  'messages',
  'draftAssets',
  'inspirations',
  'kbInterviews',
  'sourceItems',
  'writingStrategies',
  'contentAnalyses',
  'topicItems',
  'creationPlans',
  'planEntries',
] as const;

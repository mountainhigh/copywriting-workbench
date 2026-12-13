import { defaults, type Project } from '../core/project';
import { migrateV3 } from './upgrade';
import type { CreativeRows } from '../types/creative';
import Dexie, { type Table } from 'dexie';
import { DEFAULT_API_BASE_URL, DEFAULT_MODEL_NAME } from '../core/config';
import type {
  ChatMessage,
  ChatSession,
  DraftAsset,
  InspirationItem,
  KnowledgeBaseRecord,
} from '../types/workbench';

export type LocalSettings = {
  apiBaseUrl: string;
  modelName: string;
  globalShortcut: string;
  minimizeToTray: boolean;
  launchAtLogin: boolean;
};

class WorkbenchDatabase extends Dexie {
  knowledgeBases!: Table<KnowledgeBaseRecord, string>;
  sessions!: Table<ChatSession, string>;
  messages!: Table<ChatMessage, string>;
  draftAssets!: Table<DraftAsset, string>;
  inspirations!: Table<InspirationItem, string>;

  kbInterviews!: Table<CreativeRows['kbInterviews'][number], string>;
  sourceItems!: Table<CreativeRows['sourceItems'][number], string>;
  topicItems!: Table<CreativeRows['topicItems'][number], string>;
  writingStrategies!: Table<CreativeRows['writingStrategies'][number], string>;
  contentAnalyses!: Table<CreativeRows['contentAnalyses'][number], string>;
  creationPlans!: Table<CreativeRows['creationPlans'][number], string>;
  planEntries!: Table<CreativeRows['planEntries'][number], string>;

  workspaces!: Table<Project, string>;
  projectMaterials!: Table<any, string>;
  projectRules!: Table<any, string>;
  importBatches!: Table<any, string>;
  operationReceipts!: Table<any, string>;
  publicationFacts!: Table<any, string>;
  workTopics!: Table<any, string>;

  constructor() {
    super('copywriting-workbench-v1');
    this.version(1).stores({
      knowledgeBases: 'id, entityType, updatedAt, isActive',
      sessions: 'id, entityMode, platformMode, updatedAt, kbId',
      messages: 'id, sessionId, createdAt',
      draftAssets: 'id, platform, entityType, status, isStarred, updatedAt',
      inspirations: 'id, createdAt, isConverted',
    });
    // Dexie 在单次版本事务中添加表，保留 v1 全部主键、索引及原记录。
    const shared = 'id, workspaceId, [workspaceId+updatedAt]';
    this.version(2).stores({
      kbInterviews: shared + ', kbId',
      sourceItems: shared + ', [workspaceId+canonicalUrlKey], canonicalUrlKey',
      topicItems: shared + ', status, kbId',
      writingStrategies: shared + ', kind',
      contentAnalyses: shared,
      creationPlans: shared + ', [workspaceId+startDate]',
      planEntries: shared + ', [workspaceId+date], planId, topicId, draftAssetId',
    });
    this.version(3)
      .stores({
        knowledgeBases: shared + ',entityType,updatedAt,isActive',
        sessions: shared + ',entityMode,platformMode,updatedAt,kbId',
        messages: 'id,sessionId,createdAt,workspaceId,[workspaceId+sessionId+createdAt]',
        draftAssets:
          shared +
          ',platform,entityType,status,isStarred,updatedAt,&[workspaceId+workId+revisionNo],&[workspaceId+seriesKey+workNo]',
        inspirations: 'id,createdAt,isConverted,workspaceId,[workspaceId+createdAt]',
        topicItems: shared + ',status,kbId,[workspaceId+originKey]',
        workspaces: 'id,&[entityMode+nameKey]',
        projectMaterials: shared + ',&[workspaceId+originKey],[workspaceId+kind]',
        projectRules: shared + ',&[workspaceId+ruleKey+version]',
        importBatches: shared + ',[workspaceId+createdAt]',
        operationReceipts: 'id,workspaceId',
        publicationFacts: shared + ',[workspaceId+workId]',
        workTopics: shared + ',&[workspaceId+workId+topicId],[workspaceId+topicId]',
      })
      .upgrade(migrateV3);
    this.on('populate', (tx) =>
      tx
        .table('workspaces')
        .bulkAdd(defaults())
        .then(() => undefined),
    );
  }
}

export const db = new WorkbenchDatabase();
const SETTINGS_KEY = 'workbench_settings_v1';
const DEFAULT_SETTINGS: LocalSettings = {
  apiBaseUrl: DEFAULT_API_BASE_URL,
  modelName: DEFAULT_MODEL_NAME,
  globalShortcut: 'Alt+Shift+W',
  minimizeToTray: true,
  launchAtLogin: false,
};

export function loadLocalSettings(): LocalSettings {
  try {
    const parsed = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') as Partial<LocalSettings>;
    const safe: LocalSettings = {
      apiBaseUrl:
        typeof parsed.apiBaseUrl === 'string' && parsed.apiBaseUrl.trim()
          ? parsed.apiBaseUrl.trim()
          : DEFAULT_SETTINGS.apiBaseUrl,
      modelName:
        typeof parsed.modelName === 'string' && parsed.modelName.trim()
          ? parsed.modelName.trim()
          : DEFAULT_SETTINGS.modelName,
      globalShortcut:
        typeof parsed.globalShortcut === 'string'
          ? parsed.globalShortcut
          : DEFAULT_SETTINGS.globalShortcut,
      minimizeToTray:
        typeof parsed.minimizeToTray === 'boolean'
          ? parsed.minimizeToTray
          : DEFAULT_SETTINGS.minimizeToTray,
      launchAtLogin:
        typeof parsed.launchAtLogin === 'boolean'
          ? parsed.launchAtLogin
          : DEFAULT_SETTINGS.launchAtLogin,
    };
    // Remove legacy API keys, billing fields and mock switches instead of carrying them forward.
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(safe));
    return safe;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveLocalSettings(settings: LocalSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

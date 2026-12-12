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

  constructor() {
    super('copywriting-workbench-v1');
    this.version(1).stores({
      knowledgeBases: 'id, entityType, updatedAt, isActive',
      sessions: 'id, entityMode, platformMode, updatedAt, kbId',
      messages: 'id, sessionId, createdAt',
      draftAssets: 'id, platform, entityType, status, isStarred, updatedAt',
      inspirations: 'id, createdAt, isConverted',
    });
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
    const parsed = JSON.parse(
      localStorage.getItem(SETTINGS_KEY) || '{}'
    ) as Partial<LocalSettings>;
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

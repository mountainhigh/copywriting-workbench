import type {
  ChatSession,
  ContentPlatformMode,
  EntityMode,
  EnterpriseSkillId,
  KnowledgeBaseRecord,
} from './workbench';

export type LicenseStatus =
  | { ok: false; reason: string }
  | { ok: true; license: { id: string; expiresAt: number | null } };
export type SessionScope = {
  entityMode: EntityMode;
  platformMode: ContentPlatformMode;
  kbId?: string;
  purpose: 'public' | 'internal';
  skill?: EnterpriseSkillId;
};
export type ScopedSession = ChatSession & Pick<SessionScope, 'purpose' | 'skill'>;
export type LocalDocument = { name: string; text: string; confirmFullText?: boolean };

export type ModelSettings = {
  apiBaseUrl: string;
  modelName: string;
  hasKey: boolean;
  keyHint: string | null;
  globalShortcut: string;
  minimizeToTray: boolean;
  launchAtLogin: boolean;
  dataPath: string;
};
export type SettingsUpdate = Omit<ModelSettings, 'hasKey' | 'keyHint' | 'dataPath'> & {
  apiKey?: string;
};
export type QuickRefineId = 'deai' | 'conversational' | 'shorten30';
export type GenerateRequest = {
  requestId: string;
  sessionId: string;
  input: string;
  attachments: LocalDocument[];
  reviewed: boolean;
  strategyIds?: string[];
  l2Recipient?: string;
  stance?: '甲方' | '乙方';
  refinement?: string;
  quickRefine?: QuickRefineId;
};
export interface CreativeAPI {
  creativeTask(req: import('./creative').TaskRequest): Promise<unknown>;
  setWorkspace(mode: EntityMode, id?: string): Promise<import('../core/project').Scope | void>;
  searchStatus(): Promise<{ hasKey: boolean; verified: boolean; hasTikHubKey: boolean; tikHubVerified: boolean }>;
  saveSearchKey(): Promise<void>;
  saveTikHubKey(key?: string): Promise<void>;
  openSource(url: string): Promise<void>;
}
export interface DesktopAPI extends CreativeAPI {
  readonly isMac?: boolean;
  bootstrap(stage: 'begin' | 'complete'): Promise<import('../core/project').Scope>;
  projects(input: {
    action: 'list' | 'create' | 'rename';
    name?: string;
    id?: string;
    revision?: number;
    opId?: string;
  }): Promise<import('../core/project').Project[]>;
  directory(input: import('./directory').DirectoryRequest): Promise<any>;
  writing(input: any): Promise<any>;
  backup(range: 'project' | 'all'): Promise<boolean>;
  getLicenseStatus(): Promise<LicenseStatus>;
  getDeviceCode(): Promise<string>;
  activate(code: string): Promise<LicenseStatus>;
  getSettings(): Promise<ModelSettings>;
  saveSettings(settings: SettingsUpdate): Promise<ModelSettings>;
  testConnection(): Promise<string>;
  clearCache(): Promise<void>;
  openGatewayPage(page: 'register'): Promise<void>;
  pickDocument(): Promise<LocalDocument | null>;
  readDocument(input: { name: string; bytes: Uint8Array }): Promise<LocalDocument>;
  previewKnowledge(document: LocalDocument, mode?: EntityMode): Promise<KnowledgeBaseRecord>;
  saveKnowledge(document: LocalDocument, mode: EntityMode): Promise<KnowledgeBaseRecord>;
  removeKnowledge(id: string): Promise<void>;
  savePreference(id: string, text: string): Promise<KnowledgeBaseRecord>;
  createSession(scope: SessionScope): Promise<ScopedSession>;
  removeSession(id: string): Promise<void>;
  generate(request: GenerateRequest): Promise<string>;
  invalidateGenerationContext(): Promise<void>;
  cancelGeneration(requestId: string): Promise<void>;
  onChunk(callback: (requestId: string, text: string) => void): () => void;
  onLicenseStatus(callback: (status: LicenseStatus) => void): () => void;
  onNewInspiration(callback: () => void): () => void;
  copy(text: string): Promise<void>;
  exportDraft(id: string, updatedAt: number, format: 'md' | 'docx'): Promise<boolean>;
  exportFile(name: string, text: string, format: 'md' | 'docx' | 'json'): Promise<boolean>;
}
declare global {
  interface Window {
    electronAPI?: DesktopAPI;
  }
}

import { assertCurrent, currentScope } from './project';
import type { KnowledgeBaseRecord } from '../types/workbench';
import type {
  DesktopAPI,
  GenerateRequest,
  LocalDocument,
  ModelSettings,
  ScopedSession,
  SessionScope,
  SettingsUpdate,
} from '../types/desktop';
import { db, loadLocalSettings } from '../db/database';
import { assertKnowledgeImport, parseKnowledgeBase } from './kbParser';
import { removeScopedHistory } from './webHistory';
import { DEFAULT_API_BASE_URL, DEFAULT_MODEL_NAME } from './config';

export type WebRuntime = Omit<
  DesktopAPI,
  | keyof import('../types/desktop').CreativeAPI
  | 'getLicenseStatus'
  | 'getDeviceCode'
  | 'activate'
  | 'onLicenseStatus'
  | 'onNewInspiration'
  | 'clearCache'
  | 'pickDocument'
  | 'openGatewayPage'
  | 'directory'
  | 'bootstrap'
  | 'projects'
  | 'backup'
  | 'writing'
  | 'exportDraft'
  | 'invalidateGenerationContext'
>;

const SETTINGS_KEY = 'workbench_web_settings_v1';
const MAX_DOC_BYTES = 4 * 1024 * 1024;
const L2 = /^#{1,6}\s*(?:[一二三四五六七八九十〇零\d]+[、.．)）]?\s*)?L2\s*[-—：:].*$/im;
const L3 = /^#{1,6}\s*(?:[一二三四五六七八九十〇零\d]+[、.．)）]?\s*)?L3\s*[-—：:].*$/im;
const listeners = new Set<(requestId: string, text: string) => void>();
const activeRequests = new Map<string, AbortController>();
const reviewPreviews = new Map<string, number>();
const busySessions = new Set<string>();
type WebSettings = Pick<
  SettingsUpdate,
  'apiBaseUrl' | 'modelName' | 'globalShortcut' | 'minimizeToTray' | 'launchAtLogin'
>;
const defaults: WebSettings = {
  apiBaseUrl: DEFAULT_API_BASE_URL,
  modelName: DEFAULT_MODEL_NAME,
  globalShortcut: 'Alt+Shift+W',
  minimizeToTray: true,
  launchAtLogin: false,
};

function readSettings(): WebSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    const parsed = (raw ? JSON.parse(raw) : loadLocalSettings()) as Partial<WebSettings>;
    return {
      apiBaseUrl: typeof parsed.apiBaseUrl === 'string' ? parsed.apiBaseUrl : defaults.apiBaseUrl,
      modelName: typeof parsed.modelName === 'string' ? parsed.modelName : defaults.modelName,
      globalShortcut: defaults.globalShortcut,
      minimizeToTray: defaults.minimizeToTray,
      launchAtLogin: defaults.launchAtLogin,
    };
  } catch {
    return defaults;
  }
}

function normalizedEndpoint(baseUrl: string): string {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error('模型服务地址无效');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname.toLowerCase());
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))
  )
    throw new Error('模型服务必须使用 HTTPS；仅 localhost、127.0.0.1 和 ::1 可使用 HTTP');
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString().replace(/\/$/, '');
}

function scopedSession(s: SessionScope): asserts s is SessionScope {
  if (
    !s ||
    !['PERSONAL', 'ENTERPRISE'].includes(s.entityMode) ||
    !['ALL_IN_ONE', 'MOMENTS', 'ARTICLE', 'VIDEO'].includes(s.platformMode) ||
    !['public', 'internal'].includes(s.purpose)
  )
    throw new Error('会话范围无效');
  if (
    s.purpose === 'internal' &&
    (s.entityMode !== 'ENTERPRISE' ||
      !['MEETING_ACTION', 'CONTRACT_AUDIT', 'PROPOSAL_ADVISOR'].includes(s.skill ?? ''))
  )
    throw new Error('内部会话必须选择有效企业技能');
  if (s.purpose === 'public' && s.skill) throw new Error('公开创作会话不能携带内部技能');
}

function reviewKey(doc: LocalDocument, entityMode: string): string {
  const { workspaceId, epoch } = currentScope();
  return JSON.stringify([workspaceId, epoch, entityMode, doc.name, doc.text]);
}

function knowledgeDocument(document: LocalDocument, mode: KnowledgeBaseRecord['entityType'] | undefined, saving: boolean) {
  if (
    !document || typeof document.name !== 'string' || !/\.(md|txt|docx)$/i.test(document.name) ||
    /[\0\r\n]/.test(document.name) || typeof document.text !== 'string' || document.text.includes('\0') ||
    (document.confirmFullText !== undefined && typeof document.confirmFullText !== 'boolean') ||
    new TextEncoder().encode(document.text).byteLength > MAX_DOC_BYTES ||
    (mode !== undefined && !['ENTERPRISE', 'PERSONAL'].includes(mode))
  ) throw Error('文档内容或主体类型无效');
  const parsed = parseKnowledgeBase(document.name, document.text, mode ?? currentScope().entityMode);
  assertKnowledgeImport(parsed, document, saving);
  return parsed;
}

async function parseDoc(name: string, bytes: Uint8Array): Promise<LocalDocument> {
  if (bytes.byteLength > MAX_DOC_BYTES) throw new Error('文件超过 4 MiB 限制');
  if (/\.docx$/i.test(name)) {
    try {
      const mammoth = await import('mammoth');
      const result = await mammoth.convertToHtml({
        arrayBuffer: bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ) as ArrayBuffer,
      });
      const marked = result.value
        .replace(
          /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi,
          (_m, level, body) => `${'#'.repeat(Number(level))} ${body}\n\n`,
        )
        .replace(/<li\b[^>]*>/gi, '- ')
        .replace(/<\/(?:p|li|ul|ol|table|tr|div)>/gi, '\n')
        .replace(/<br\s*\/?>/gi, '\n');
      const text = marked
        .replace(/<[^>]*>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .trim();
      if (text) return { name, text };
    } catch {
      /* below: provide the same actionable guidance for parse failures */
    }
    throw new Error('DOCX 解析失败，请确认文件未损坏；如标题结构丢失，请另存为 Markdown 后重新导入');
  }
  if (!/\.(md|txt)$/i.test(name)) throw new Error('仅支持 Markdown、TXT 和 DOCX 文件');
  return { name, text: new TextDecoder().decode(bytes) };
}

export const webRuntime: WebRuntime = {
  async getSettings(): Promise<ModelSettings> {
    const s = readSettings();
    return { ...s, hasKey: false, keyHint: null, dataPath: '静态预览 · 浏览器本地存储' };
  },
  async saveSettings(update: SettingsUpdate): Promise<ModelSettings> {
    const current = readSettings();
    const next: WebSettings = {
      ...current,
      apiBaseUrl: update.apiBaseUrl.trim(),
      modelName: update.modelName.trim(),
    };
    normalizedEndpoint(next.apiBaseUrl);
    if (!next.modelName) throw new Error('请填写模型名称');
    if (update.apiKey) throw Error('请使用桌面客户端配置模型');
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    return this.getSettings();
  },
  async testConnection(): Promise<string> {
    throw Error('静态预览不支持联网');
  },
  async readDocument(input) {
    if (!(input.bytes instanceof Uint8Array)) throw new Error('文档内容无效');
    return parseDoc(input.name, input.bytes);
  },
  async previewKnowledge(document, mode) {
    const parsed = knowledgeDocument(document, mode, false);
    reviewPreviews.clear();
    reviewPreviews.set(reviewKey(document, parsed.entityType), Date.now() + 10 * 60 * 1000);
    return { ...parsed, id: 'preview', isActive: false, updatedAt: Date.now(), reviewed: false };
  },
  async saveKnowledge(document, mode) {
    const owner = currentScope();
    const parsed = knowledgeDocument(document, mode, true);
    const key = reviewKey(document, parsed.entityType);
    if ((reviewPreviews.get(key) ?? 0) < Date.now())
      throw new Error('请先预览并确认此版本的知识库内容');
    reviewPreviews.delete(key);
    if (parsed.entityType !== owner.entityMode) throw Error('请切换到对应的主体后重新导入');
    const record = {
      ...parsed,
      workspaceId: owner.workspaceId,
      id: crypto.randomUUID(),
      isActive: true,
      updatedAt: Date.now(),
      reviewed: true,
    } as KnowledgeBaseRecord;
    await db.transaction('rw', db.knowledgeBases, async () => {
      assertCurrent(owner);
      await db.knowledgeBases.where('workspaceId').equals(owner.workspaceId).modify({ isActive: false });
      assertCurrent(owner);
      await db.knowledgeBases.put(record);
      assertCurrent(owner);
    });
    return record;
  },
  async removeKnowledge(id) {
    await db.knowledgeBases.delete(id);
  },
  async savePreference(id, text) {
    const kb = await db.knowledgeBases.get(id);
    if (!kb?.reviewed || !kb.l1PublicContent || !text.trim() || text.length > 20000)
      throw new Error('知识库不存在或内容无效');
    const start = kb.rawContent.indexOf(kb.l1PublicContent);
    if (start < 0) throw new Error('请先重新审核知识库分区');
    const end = start + kb.l1PublicContent.length;
    kb.rawContent = `${kb.rawContent.slice(0, end)}\n\n### 长期表达偏好\n${text
      .trim()
      .split(/\r?\n/)
      .map((line) => `> ${line}`)
      .join('\n')}\n\n${kb.rawContent.slice(end)}`;
    kb.reviewed = false;
    kb.l1PublicContent = '';
    kb.updatedAt = Date.now();
    await db.knowledgeBases.put(kb);
    return kb;
  },
  async createSession(scope: SessionScope): Promise<ScopedSession> {
    scopedSession(scope);
    if (scope.kbId) {
      const kb = await db.knowledgeBases.get(scope.kbId);
      if (!kb || kb.entityType !== scope.entityMode || !kb.reviewed)
        throw new Error('会话知识库不存在、主体模式不匹配或尚未审核');
    }
    const session: ScopedSession = {
      ...scope,
      workspaceId: currentScope().workspaceId,
      id: crypto.randomUUID(),
      title: '新会话',
      updatedAt: Date.now(),
    };
    await db.sessions.put(session);
    return session;
  },
  async removeSession(id) {
    if (busySessions.has(id)) throw new Error('会话正在生成，请等待或取消后再删除');
    await db.transaction('rw', db.sessions, db.messages, async () => {
      await db.sessions.delete(id);
      await db.messages.where('sessionId').equals(id).delete();
    });
    await removeScopedHistory(id);
  },
  async generate(): Promise<string> {
    throw Error('静态预览不支持联网');
  },
  async cancelGeneration(requestId) {
    activeRequests.get(requestId)?.abort();
  },
  onChunk(callback) {
    listeners.add(callback);
    return () => {
      listeners.delete(callback);
    };
  },
  async copy(text) {
    await navigator.clipboard.writeText(text);
  },
  async exportFile(name, text, format) {
    if (!['md', 'docx', 'json'].includes(format)) throw new Error('导出格式无效');
    const extension = format === 'docx' ? 'doc' : format;
    const body = format === 'docx' ? wordHtml(text) : text;
    const mime =
      format === 'docx'
        ? 'application/msword;charset=utf-8'
        : format === 'json'
          ? 'application/json;charset=utf-8'
          : 'text/markdown;charset=utf-8';
    const blob = new Blob([body], { type: mime });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${name.replace(/[\\/:*?"<>|]/g, '_').replace(/\.(?:md|docx|doc|json)$/i, '')}.${extension}`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  },
};

function wordHtml(text: string): string {
  const escape = (value: string) =>
    value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const paragraphs = text
    .split(/\r?\n/)
    .map((line) => `<p>${escape(line) || '&nbsp;'}</p>`)
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>文案导出</title></head><body>${paragraphs}</body></html>`;
}

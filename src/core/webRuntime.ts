import type { KnowledgeBaseRecord } from '../types/workbench';
import type { DesktopAPI, GenerateRequest, LocalDocument, ModelSettings, ScopedSession, SessionScope, SettingsUpdate } from '../types/desktop';
import { db, loadLocalSettings } from '../db/database';
import { parseKnowledgeBase } from './kbParser';
import { buildWorkbenchSystemPrompt, buildEnterpriseSkillPrompt } from './prompts';
import { streamChatCompletion } from './llmClient';
import { loadBrowserApiKey, saveBrowserApiKey } from './webKeyStore';
import { readScopedHistory, writeScopedHistory, removeScopedHistory } from './webHistory';
import { DEFAULT_API_BASE_URL, DEFAULT_MODEL_NAME, EMPTY_GATEWAY_USAGE, normalizeGatewayUsage, recordGatewayUsage, maskApiKey } from './config';

export type WebRuntime = Omit<DesktopAPI, 'getLicenseStatus' | 'getDeviceCode' | 'activate' | 'onLicenseStatus' | 'onNewInspiration' | 'clearCache' | 'pickDocument' | 'openGatewayPage'>;

const SETTINGS_KEY = 'workbench_web_settings_v1';
const USAGE_KEY = 'workbench_web_usage_v1';
const MAX_DOC_BYTES = 4 * 1024 * 1024;
const L2 = /^#{1,6}\s*(?:[一二三四五六七八九十〇零\d]+[、.．)）]?\s*)?L2\s*[-—：:].*$/im;
const L3 = /^#{1,6}\s*(?:[一二三四五六七八九十〇零\d]+[、.．)）]?\s*)?L3\s*[-—：:].*$/im;
const listeners = new Set<(requestId: string, text: string) => void>();
const activeRequests = new Map<string, AbortController>();
const reviewPreviews = new Map<string, number>();
const busySessions = new Set<string>();
let usage = (() => {
  try { return normalizeGatewayUsage(JSON.parse(localStorage.getItem(USAGE_KEY) || 'null')); }
  catch { return EMPTY_GATEWAY_USAGE; }
})();

type WebSettings = Pick<SettingsUpdate, 'apiBaseUrl' | 'modelName' | 'globalShortcut' | 'minimizeToTray' | 'launchAtLogin'>;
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
  } catch { return defaults; }
}

function normalizedEndpoint(baseUrl: string): string {
  let url: URL;
  try { url = new URL(baseUrl); } catch { throw new Error('模型服务地址无效'); }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname.toLowerCase());
  if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)))
    throw new Error('模型服务必须使用 HTTPS；仅 localhost、127.0.0.1 和 ::1 可使用 HTTP');
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString().replace(/\/$/, '');
}

function scopedSession(s: SessionScope): asserts s is SessionScope {
  if (!s || !['PERSONAL', 'ENTERPRISE'].includes(s.entityMode) || !['ALL_IN_ONE', 'MOMENTS', 'ARTICLE', 'VIDEO'].includes(s.platformMode) || !['public', 'internal'].includes(s.purpose)) throw new Error('会话范围无效');
  if (s.purpose === 'internal' && (s.entityMode !== 'ENTERPRISE' || !['MEETING_ACTION', 'CONTRACT_AUDIT', 'PROPOSAL_ADVISOR'].includes(s.skill ?? ''))) throw new Error('内部会话必须选择有效企业技能');
  if (s.purpose === 'public' && s.skill) throw new Error('公开创作会话不能携带内部技能');
}

function reviewKey(doc: LocalDocument, entityMode: string): string {
  return `${entityMode}\0${doc.name}\0${doc.text}`;
}

async function parseDoc(name: string, bytes: Uint8Array): Promise<LocalDocument> {
  if (bytes.byteLength > MAX_DOC_BYTES) throw new Error('文件超过 4 MiB 限制');
  if (/\.docx$/i.test(name)) {
    try {
      const mammoth = await import('mammoth');
      const result = await mammoth.convertToHtml({ arrayBuffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer });
      const marked = result.value
        .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, level, body) => `${'#'.repeat(Number(level))} ${body}\n\n`)
        .replace(/<li\b[^>]*>/gi, '- ').replace(/<\/(?:p|li|ul|ol|table|tr|div)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n');
      const text = marked.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
      if (text) return { name, text };
    } catch { /* below: provide the same actionable guidance for parse failures */ }
    throw new Error('DOCX 解析失败，请确认文件未损坏；如标题结构丢失，请另存为 Markdown 后重新导入');
  }
  if (!/\.(md|txt)$/i.test(name)) throw new Error('仅支持 Markdown、TXT 和 DOCX 文件');
  return { name, text: new TextDecoder().decode(bytes) };
}

function requestStream(endpoint: string, key: string, model: string, messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>, signal: AbortSignal, onChunk: (value: string) => void): Promise<{ text: string; usage?: { inputTokens: number; outputTokens: number } }> {
  return new Promise((resolve, reject) => {
    let usageTokens: { inputTokens: number; outputTokens: number } | undefined;
    void streamChatCompletion({ apiBaseUrl: endpoint, apiKey: key, modelName: model }, messages, {
      onChunk,
      onDone: text => resolve({ text, usage: usageTokens }),
      onUsage: value => { usageTokens = value; },
      onError: message => {
        if (/HTTP 0/.test(message)) reject(new Error('模型服务返回了重定向，浏览器请求已拒绝；请直接填写最终 HTTPS 服务地址'));
        else if (/无法连接模型服务/.test(message)) reject(new Error('浏览器无法连接模型服务：请检查网络与 CORS，服务端需允许 OPTIONS 预检及 Authorization、Content-Type 请求头'));
        else reject(new Error(message));
      },
    }, signal).catch(reject);
  });
}

export const webRuntime: WebRuntime = {
  async getSettings(): Promise<ModelSettings> {
    const s = readSettings();
    const endpoint = normalizedEndpoint(s.apiBaseUrl);
    const key = await loadBrowserApiKey(endpoint);
    return { ...s, hasKey: Boolean(key), keyHint: key ? maskApiKey(key) : null, usage: normalizeGatewayUsage(usage), dataPath: '浏览器本地存储' };
  },
  async saveSettings(update: SettingsUpdate): Promise<ModelSettings> {
    const current = readSettings();
    const next: WebSettings = { ...current, apiBaseUrl: update.apiBaseUrl.trim(), modelName: update.modelName.trim() };
    normalizedEndpoint(next.apiBaseUrl);
    if (!next.modelName) throw new Error('请填写模型名称');
    if (typeof update.apiKey === 'string' && update.apiKey.trim()) await saveBrowserApiKey(update.apiKey.trim(), normalizedEndpoint(next.apiBaseUrl));
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    return this.getSettings();
  },
  async testConnection(): Promise<string> {
    const s = readSettings();
    const endpoint = normalizedEndpoint(s.apiBaseUrl);
    const key = await loadBrowserApiKey(endpoint);
    if (!key) throw new Error('请先保存 API Key');
    let response: Response;
    try { response = await fetch(`${endpoint}/models`, { headers: { Authorization: `Bearer ${key}` }, redirect: 'manual' }); }
    catch { throw new Error('连接失败：浏览器网络错误，可能是服务端未开放 CORS（需允许 OPTIONS 预检及 Authorization、Content-Type 请求头）'); }
    if (response.type === 'opaqueredirect' || response.status === 0 || (response.status >= 300 && response.status < 400)) throw new Error('模型服务返回了重定向，浏览器请求已拒绝');
    if (!response.ok) throw new Error(`连接测试失败（HTTP ${response.status}）`);
    return `连接成功：${s.modelName}（Key ${maskApiKey(key)}）`;
  },
  async readDocument(input) {
    if (!(input.bytes instanceof Uint8Array)) throw new Error('文档内容无效');
    return parseDoc(input.name, input.bytes);
  },
  async previewKnowledge(document, mode) {
    const parsed = parseKnowledgeBase(document.name, document.text, mode);
    if (parsed.entityType === 'ENTERPRISE' && !parsed.l1PublicContent) throw new Error('无法识别明确的 L1 区域，拒绝保存为可用知识库');
    reviewPreviews.set(reviewKey(document, parsed.entityType), Date.now() + 10 * 60 * 1000);
    return { ...parsed, id: 'preview', isActive: false, updatedAt: Date.now(), reviewed: false };
  },
  async saveKnowledge(document, mode) {
    const parsed = parseKnowledgeBase(document.name, document.text, mode);
    const key = reviewKey(document, parsed.entityType);
    if ((reviewPreviews.get(key) ?? 0) < Date.now()) throw new Error('请先预览并确认此版本的知识库内容');
    reviewPreviews.delete(key);
    if (parsed.entityType === 'ENTERPRISE' && !parsed.l1PublicContent) throw new Error('无法识别明确的 L1 区域，拒绝保存为可用知识库');
    const record = { ...parsed, id: crypto.randomUUID(), isActive: true, updatedAt: Date.now(), reviewed: true } as KnowledgeBaseRecord;
    await db.knowledgeBases.toCollection().modify(item => { item.isActive = false; });
    await db.knowledgeBases.put(record);
    return record;
  },
  async removeKnowledge(id) { await db.knowledgeBases.delete(id); },
  async savePreference(id, text) {
    const kb = await db.knowledgeBases.get(id);
    if (!kb?.reviewed || !kb.l1PublicContent || !text.trim() || text.length > 20000) throw new Error('知识库不存在或内容无效');
    const start = kb.rawContent.indexOf(kb.l1PublicContent);
    if (start < 0) throw new Error('请先重新审核知识库分区');
    const end = start + kb.l1PublicContent.length;
    kb.rawContent = `${kb.rawContent.slice(0, end)}\n\n### 长期表达偏好\n${text.trim().split(/\r?\n/).map(line => `> ${line}`).join('\n')}\n\n${kb.rawContent.slice(end)}`;
    kb.reviewed = false; kb.l1PublicContent = ''; kb.updatedAt = Date.now();
    await db.knowledgeBases.put(kb);
    return kb;
  },
  async createSession(scope: SessionScope): Promise<ScopedSession> {
    scopedSession(scope);
    if (scope.kbId) {
      const kb = await db.knowledgeBases.get(scope.kbId);
      if (!kb || kb.entityType !== scope.entityMode || !kb.reviewed) throw new Error('会话知识库不存在、主体模式不匹配或尚未审核');
    }
    const session: ScopedSession = { ...scope, id: crypto.randomUUID(), title: '新会话', updatedAt: Date.now() };
    await db.sessions.put(session);
    return session;
  },
  async removeSession(id) {
    if (busySessions.has(id)) throw new Error('会话正在生成，请等待或取消后再删除');
    await db.transaction('rw', db.sessions, db.messages, async () => { await db.sessions.delete(id); await db.messages.where('sessionId').equals(id).delete(); });
    await removeScopedHistory(id);
  },
  async generate(request: GenerateRequest): Promise<string> {
    const req = request;
    if (!req || !/^[A-Za-z0-9_-]{8,100}$/.test(req.requestId) || typeof req.sessionId !== 'string' || !req.sessionId || !req.input || req.input.length > 50000 || !Array.isArray(req.attachments) || req.attachments.length > 5 || req.reviewed !== true) throw new Error('创作请求无效、未完成审核或超出长度限制');
    if (busySessions.has(req.sessionId) || activeRequests.has(req.requestId)) throw new Error('该会话已有请求正在生成，请等待或取消后重试');
    busySessions.add(req.sessionId);
    const controller = new AbortController();
    activeRequests.set(req.requestId, controller);
    try {
    const session = await db.sessions.get(req.sessionId) as ScopedSession | undefined;
    if (!session) throw new Error('会话不存在，请新建会话后重试');
    const s = readSettings();
    const endpoint = normalizedEndpoint(s.apiBaseUrl);
    const key = await loadBrowserApiKey(endpoint);
    if (!key) throw new Error('请先在设置中绑定并保存模型 API Key');
    const kb = session.kbId ? await db.knowledgeBases.get(session.kbId) : undefined;
    if (session.kbId && (!kb || !kb.reviewed)) throw new Error('知识库尚未审核，请重新预览并确认 L1');
    if (req.attachments.some(a => !a || typeof a.name !== 'string' || typeof a.text !== 'string' || new TextEncoder().encode(a.text).byteLength > MAX_DOC_BYTES)) throw new Error('附件无效或超过 4 MiB 限制');
    const userContent = [req.input, ...req.attachments.map(a => `【附件：${a.name}】\n${a.text}`), req.refinement ? `【本次修改要求】\n${req.refinement}` : ''].filter(Boolean).join('\n\n');
    if (!userContent.trim()) throw new Error('请输入创作素材');
    if (L3.test(userContent)) throw new Error('内容含 L3 区域，禁止发送给模型');
    const containsL2 = L2.test(userContent);
    const isInternal = session.purpose === 'internal';
    if (isInternal && session.skill === 'MEETING_ACTION' && containsL2) throw new Error('决策待办技能不允许发送 L2 内容');
    if (!isInternal && containsL2) throw new Error('对外会话禁止发送 L2 内部内容');
    const allowL2 = isInternal && session.skill !== 'MEETING_ACTION' && Boolean(kb?.l2InternalContent);
    if (isInternal && (containsL2 || allowL2) && (!req.l2Recipient || normalizedEndpoint(req.l2Recipient) !== endpoint)) throw new Error('请明确确认当前模型接收方后再发送 L2 内容');
    if (isInternal && !['MEETING_ACTION', 'CONTRACT_AUDIT', 'PROPOSAL_ADVISOR'].includes(session.skill ?? '')) throw new Error('所选内部技能无效');
    if (kb?.entityType === 'ENTERPRISE' && !kb.l1PublicContent.trim()) throw new Error('企业知识库尚无可用的已审核 L1 区，已拒绝发送');

      const history = await readScopedHistory(session.id, endpoint);
      const system = isInternal ? buildEnterpriseSkillPrompt(session.skill!, kb, allowL2) : buildWorkbenchSystemPrompt(session.entityMode, session.platformMode, kb);
      const user = [isInternal && req.stance ? `审查立场：${req.stance}` : '', userContent].filter(Boolean).join('\n\n');
      const result = await requestStream(endpoint, key, s.modelName, [{ role: 'system', content: system }, ...history, { role: 'user', content: user }], controller.signal, full => { for (const listener of listeners) listener(req.requestId, full); });
      if (result.usage) usage = recordGatewayUsage(usage, endpoint, s.modelName, result.usage);
      else usage = recordGatewayUsage(usage, endpoint, s.modelName);
      localStorage.setItem(USAGE_KEY, JSON.stringify(usage));
      await writeScopedHistory(session.id, endpoint, [...history, { role: 'user', content: user }, { role: 'assistant', content: result.text }]);
      session.updatedAt = Date.now();
      await db.sessions.put(session);
      return result.text;
    } finally { activeRequests.delete(req.requestId); busySessions.delete(req.sessionId); }
  },
  async cancelGeneration(requestId) { activeRequests.get(requestId)?.abort(); },
  onChunk(callback) { listeners.add(callback); return () => { listeners.delete(callback); }; },
  async copy(text) { await navigator.clipboard.writeText(text); },
  async exportFile(name, text, format) {
    if (!['md', 'docx', 'json'].includes(format)) throw new Error('导出格式无效');
    const extension = format === 'docx' ? 'doc' : format;
    const body = format === 'docx' ? wordHtml(text) : text;
    const mime = format === 'docx' ? 'application/msword;charset=utf-8' : format === 'json' ? 'application/json;charset=utf-8' : 'text/markdown;charset=utf-8';
    const blob = new Blob([body], { type: mime });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = `${name.replace(/[\\/:*?"<>|]/g, '_').replace(/\.(?:md|docx|doc|json)$/i, '')}.${extension}`; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  },
};

function wordHtml(text: string): string {
  const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const paragraphs = text.split(/\r?\n/).map(line => `<p>${escape(line) || '&nbsp;'}</p>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>文案导出</title></head><body>${paragraphs}</body></html>`;
}

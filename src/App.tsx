import { ProjectPicker } from './components/ProjectPicker';
import { DirectoryPanel } from './components/DirectoryPanel';
import { WritingPanel } from './components/WritingPanel';
import {
  currentScope,
  assertCurrent,
  defaultId,
  enterScope,
  canLeave,
  type Scope,
} from './core/project';
import { waitCreativeWrites } from './db/creative';
import { displayShortcut } from './core/shortcut';
import { Creative, destinations } from './components/Creative';
import { StrategyPicker } from './components/Strategies';
import { SearchSettings } from './components/Discovery';
import { emptyRows, belongs } from './core/creative';
import { readRows, archive, removeDraft } from './db/creative';
import type { CreativeContext, Page } from './types/creative';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import {
  Folders,
  NotebookPen,
  Archive,
  ArrowDownToLine,
  ArrowLeft,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Clipboard,
  FileText,
  KeyRound,
  Lightbulb,
  LockKeyhole,
  MessageSquareText,
  Pencil,
  Plus,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Upload,
  WandSparkles,
  X,
} from 'lucide-react';
import { db, loadLocalSettings, saveLocalSettings, type LocalSettings } from './db/database';
import type {
  ChatMessage,
  ChatSession,
  ContentPlatformMode,
  DraftAsset,
  DraftStatus,
  EntityMode,
  EnterpriseSkillId,
  InspirationItem,
  KnowledgeBaseRecord,
  OutputCard,
} from './types/workbench';
import type {
  DesktopAPI,
  LicenseStatus,
  LocalDocument,
  ModelSettings,
  ScopedSession,
} from './types/desktop';
import { parseOutputToCards, voiceoverCopy } from './core/outputParser';
import { RiskMarkdown } from './components/RiskMarkdown';
import { QUICK_REFINE_PROMPTS } from './core/prompts';
import { MarkdownText } from './components/MarkdownText';
import { EnterpriseEditionDialog, KeyOnboarding, SetupSteps } from './components/GatewayDialogs';
import {
  DEFAULT_API_BASE_URL,
  DEFAULT_MODEL_NAME,
  REGISTER_KEY_URL,
  isGatewayKey,
} from './core/config';
import { demoCopy, demoSkill } from './core/localDemo';

const desktopApi = (): DesktopAPI | undefined => window.electronAPI;
const isMac = desktopApi()?.isMac === true;
const desktopName = isMac ? 'macOS' : 'Windows';
type BrowserRuntime = (typeof import('./core/webRuntime'))['webRuntime'];
let browserRuntime: BrowserRuntime | undefined;
const api = () => desktopApi() ?? browserRuntime;
const invalidateQuickRefine = () => {
  void desktopApi()?.invalidateQuickRefine().catch(() => undefined);
};
const uid = () =>
  typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('');
const DEMO_KEY = 'workbench_local_demo';
const MODEL_CHECK_PENDING = 'cw-model-check-pending';
const quickRefineActions = {
  '去 AI 味': 'deai',
  '更口语': 'conversational',
  '精简 30%': 'shorten30',
} as const;

function takeVipLink() {
  const hash = new URLSearchParams(window.location.hash.slice(1));
  if (!hash.has('key')) return null;
  const key = hash.get('key')?.trim() ?? '';
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
  return { key, enterprise: hash.get('mode') === 'enterprise' };
}

let vipAtStartup = takeVipLink();
let gatewayStartup:
  | Promise<{ model?: ModelSettings; message?: string; enterprise?: boolean }>
  | undefined;

function initializeGateway() {
  gatewayStartup ??= (async () => {
    if (!desktopApi() && import.meta.env.MODE !== 'desktop') {
      browserRuntime = (await import('./core/webRuntime')).webRuntime;
    }
    const runtime = api();
    const vip = vipAtStartup;
    vipAtStartup = null;
    if (!runtime) return {};
    if (!vip || !desktopApi()) return { model: await runtime.getSettings() };
    if (!isGatewayKey(vip.key)) {
      return {
        model: await runtime.getSettings(),
        message: '链接中的通行 Key 格式无效。',
      };
    }
    try {
      const saved = await runtime.getSettings();
      const model = await runtime.saveSettings({
        apiBaseUrl: DEFAULT_API_BASE_URL,
        modelName: DEFAULT_MODEL_NAME,
        apiKey: vip.key,
        globalShortcut: saved.globalShortcut,
        minimizeToTray: saved.minimizeToTray,
        launchAtLogin: saved.launchAtLogin,
      });
      localStorage.setItem(MODEL_CHECK_PENDING, '1');
      return {
        model,
        message: '✅ 已自动绑定您的专属 VIP 额度',
        enterprise: vip.enterprise,
      };
    } catch {
      return {
        model: await runtime.getSettings(),
        message: 'VIP Key 未能保存，请在激活工作台中重新绑定。',
      };
    }
  })();
  return gatewayStartup;
}
const modes: Array<[ContentPlatformMode, string]> = [
  ['ALL_IN_ONE', '三端联动'],
  ['MOMENTS', '朋友圈'],
  ['ARTICLE', '公众号'],
  ['VIDEO', '视频号'],
];
const dnaLabels: Array<[keyof KnowledgeBaseRecord['dna'], string]> = [
  ['identity', '定位'],
  ['coreAdvantage', '差异化'],
  ['targetAudience', '受众'],
  ['toneAndStyle', '表达风格'],
  ['forbiddenRules', '禁用规则'],
];

const classroomTools = destinations.filter(([page]) =>
  page === 'discovery' || page === 'topics' || page === 'analysis',
);

export default function App() {
  const [scope, setScope] = useState(currentScope);
  const switching = useRef(false);
  const [initialPage, setInitial] = useState<Page>();
  const [expired, setExpired] = useState(false);
  const incomingKnowledge = useRef<LocalDocument>();
  async function change(
    mode: EntityMode, id?: string, page?: Page, readOnly = false, document?: LocalDocument,
  ) {
    if (switching.current || !canLeave()) return;
    const target =
      id ??
      (mode === 'PERSONAL' && desktopApi() ? localStorage.getItem('cw-personal-project') : null) ??
      defaultId(mode);
    switching.current = true;
    try {
      await waitCreativeWrites();
      const next = (await desktopApi()?.setWorkspace(mode, target)) || {
        entityMode: mode,
        workspaceId: target,
        epoch: uid(),
      };
      enterScope(next);
      gatewayStartup = undefined;
      localStorage.setItem('cw-mode', mode);
      if (mode === 'PERSONAL') localStorage.setItem('cw-personal-project', target);
      incomingKnowledge.current = document;
      setInitial(page);
      setExpired(readOnly);
      setScope(next);
    } finally {
      switching.current = false;
    }
  }
  return (
    <Workspace
      key={scope.epoch}
      owner={scope}
      change={change}
      initialPage={initialPage}
      expired={expired}
      incomingKnowledge={incomingKnowledge}
    />
  );
}
function Workspace({
  owner,
  change,
  initialPage,
  expired,
  incomingKnowledge,
}: {
  owner: Scope;
  change: (
    mode: EntityMode, id?: string, page?: Page, readOnly?: boolean, document?: LocalDocument,
  ) => Promise<void>;
  initialPage?: Page;
  expired: boolean;
  incomingKnowledge: { current: LocalDocument | undefined };
}) {
  const { workspaceId } = owner;
  const [writingStart, setWritingStart] = useState<{
    topicId?: string;
    planId?: string;
    initialTab?: 'policy' | 'edit' | 'works';
  }>({});
  const [entity] = useState(owner.entityMode);
  const setEntity = (next: EntityMode) => {
    if (next !== entity) void change(next).catch(() => setToast('切换失败，请重新打开工作台'));
  };
  const [license, setLicense] = useState<LicenseStatus | null>(null);
  const [deviceCode, setDeviceCode] = useState('');
  const [activationCode, setActivationCode] = useState('');
  const [activationError, setActivationError] = useState('');
  const [settings, setSettings] = useState<LocalSettings>(loadLocalSettings);
  const [modelSettings, setModelSettings] = useState<ModelSettings | null>(null);
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [gatewayReady, setGatewayReady] = useState(false);

  const [enterpriseOpen, setEnterpriseOpen] = useState(false);
  const [keyDialog, setKeyDialog] = useState(false);
  const [modelCheckPending, setModelCheckPending] = useState(
    () => localStorage.getItem(MODEL_CHECK_PENDING) === '1',
  );
  const [demoMode, setDemoMode] = useState(() => {
    try {
      return !desktopApi() || localStorage.getItem(DEMO_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [classroom, setClassroom] = useState(() => localStorage.getItem('cw-layout') !== 'full');
  const [view, setView] = useState<Page>(() => {
    if (expired) return 'library';
    if (initialPage) return initialPage;
    if (classroom) return 'studio';
    const saved = localStorage.getItem('cw-page');
    return saved === 'library' ? 'library' : 'studio';
  });
  const [advancedOpen, setAdvancedOpen] = useState(
    () => view === 'project' || view === 'writing' || destinations.some(([id]) => id === view),
  );

  const [platform, setPlatform] = useState<ContentPlatformMode>('ALL_IN_ONE');
  const [purpose, setPurpose] = useState<'public' | 'internal'>('public');
  const [skill, setSkill] = useState<EnterpriseSkillId | undefined>();
  const [knowledge, setKnowledge] = useState<KnowledgeBaseRecord[]>([]);
  const [activeKb, setActiveKb] = useState<KnowledgeBaseRecord | null>(null);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [session, setSession] = useState<ChatSession | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [demoMessages, setDemoMessages] = useState<ChatMessage[]>([]);
  const [drafts, setDrafts] = useState<DraftAsset[]>([]);
  const [outputCollapsed, setOutputCollapsed] = useState(false);
  const [inspirations, setInspirations] = useState<InspirationItem[]>([]);
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<LocalDocument[]>([]);
  const [reviewed, setReviewed] = useState(false);
  const [l2Recipient, setL2Recipient] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [search, setSearch] = useState('');
  const [draftFilter, setDraftFilter] = useState('ALL');
  const [draftEntityFilter, setDraftEntityFilter] = useState('ALL');
  const [draftStatusFilter, setDraftStatusFilter] = useState('ALL');
  const [selectedDraft, setSelectedDraft] = useState<DraftAsset | null>(null);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [inspiration, setInspiration] = useState('');
  const [kbPreview, setKbPreview] = useState<{
    document: LocalDocument;
    record: KnowledgeBaseRecord;
    mode: EntityMode;
  } | null>(null);
  const [kbEditable, setKbEditable] = useState('');
  const [kbDirty, setKbDirty] = useState(false);
  const [kbFullTextConfirmed, setKbFullTextConfirmed] = useState(false);
  const [kbSaving, setKbSaving] = useState(false);
  const [skillInput, setSkillInput] = useState('');
  const [skillOutput, setSkillOutput] = useState('');
  const [skillRecipient, setSkillRecipient] = useState('');
  const [contractStance, setContractStance] = useState<'甲方' | '乙方'>('乙方');
  const [licenseBusy, setLicenseBusy] = useState(false);
  const [existingOnly, setExistingOnly] = useState(expired);
  const [renewing, setRenewing] = useState(false);
  const inputFileRef = useRef<HTMLInputElement>(null);
  const kbFileRef = useRef<HTMLInputElement>(null);
  const sessionMatchesScope = Boolean(
    session &&
    session.entityMode === entity &&
    session.platformMode === platform &&
    session.kbId === activeKb?.id &&
    (session as ScopedSession).purpose === purpose &&
    (session as ScopedSession).skill === skill,
  );
  const enabled = Boolean(desktopApi());
  const authorized = !enabled || Boolean(license?.ok);
  const visibleMessages = demoMode && !existingOnly ? demoMessages : messages;

  const applyModel = useCallback((model: ModelSettings) => {
    setModelSettings(model);
    if (model.hasKey) setDemoMode(false);
    setSettings({
      apiBaseUrl: model.apiBaseUrl,
      modelName: model.modelName,
      globalShortcut: model.globalShortcut,
      minimizeToTray: model.minimizeToTray,
      launchAtLogin: model.launchAtLogin,
    });
  }, []);
  const markModelPending = () => {
    localStorage.setItem(MODEL_CHECK_PENDING, '1');
    setModelCheckPending(true);
  };
  const clearModelPending = () => {
    localStorage.removeItem(MODEL_CHECK_PENDING);
    setModelCheckPending(false);
  };
  const applySettingsSave = (model: ModelSettings) => {
    if (model.hasKey && !modelSettings?.hasKey) markModelPending();
    applyModel(model);
  };

  const refreshLocal = useCallback(async (preferred?: EntityMode) => {
    const [kbs, sess, assets, ideas] = await Promise.all([
      db.knowledgeBases.where('workspaceId').equals(workspaceId).reverse().sortBy('updatedAt'),
      db.sessions.where('workspaceId').equals(workspaceId).reverse().sortBy('updatedAt'),
      db.draftAssets.where('workspaceId').equals(workspaceId).reverse().sortBy('updatedAt'),
      db.inspirations.where('workspaceId').equals(workspaceId).reverse().sortBy('createdAt'),
    ]);
    assertCurrent(owner);
    setKnowledge(kbs.filter((k) => k.entityType === entity));
    setSessions(sess);
    setDrafts(assets.filter((d) => !d.hidden && d.entityType === entity));
    setInspirations(ideas);
    const active = kbs.filter((x) => x.isActive && x.entityType === entity);
    setActiveKb(active.length === 1 ? active[0] : null);
    if (active.length > 1) setToast('有多个启用的档案，请在文案台手动选择一个');
  }, []);

  useEffect(() => {
    let active = true;
    const local = refreshLocal().catch(() => {
      if (active) setToast('无法读取本地资料，请检查浏览器存储权限。');
    });
    void Promise.all([local, initializeGateway()])
      .then(([, result]) => {
        if (!active) return;
        if (result.model) {
          applyModel(result.model);
          setModelCheckPending(localStorage.getItem(MODEL_CHECK_PENDING) === '1');
        }
        if (result.message) setToast(result.message);
        if (result.enterprise) {
          setActiveKb((kb) => (kb?.entityType === 'PERSONAL' ? null : kb));
          setEntity('ENTERPRISE');
        }
      })
      .catch(() => {
        if (active) setToast('无法读取网关设置，请在系统设置中重试。');
      })
      .finally(() => {
        if (active) setGatewayReady(true);
      });

    const desktop = desktopApi();
    if (!desktop)
      return () => {
        active = false;
      };
    void Promise.all([desktop.getLicenseStatus(), desktop.getDeviceCode()])
      .then(([status, code]) => {
        if (!active) return;
        setLicense(status);
        setDeviceCode(code);
      })
      .catch((e: Error) => {
        if (!active) return;
        setActivationError(e.message || '无法读取本机授权状态');
        setLicense({ ok: false, reason: e.message || '无法读取本机授权状态' });
      });
    const offLicense = desktop.onLicenseStatus(setLicense);
    const offInspiration = desktop.onNewInspiration(() => {
      setCaptureOpen(true);
      requestAnimationFrame(() => document.getElementById('quick-idea')?.focus());
    });
    return () => {
      active = false;
      offLicense();
      offInspiration();
    };
  }, [applyModel, refreshLocal]);

  useEffect(() => {
    saveLocalSettings(settings);
  }, [settings]);
  useEffect(() => {
    try {
      localStorage.setItem(DEMO_KEY, demoMode ? '1' : '0');
    } catch {
      /* optional preference */
    }
  }, [demoMode]);
  useEffect(() => {
    if (toast) {
      const t = window.setTimeout(() => setToast(''), 2600);
      return () => clearTimeout(t);
    }
  }, [toast]);

  const refreshGateway = () => {
    void api()
      ?.getSettings()
      .then(setModelSettings)
      .catch(() => undefined);
  };

  const openGatewayPage = (page: 'register') => {
    void desktopApi()
      ?.openGatewayPage(page)
      .catch(() => setToast('无法打开官网'));
  };
  const testGatewayKey = async () => {
    const desktop = desktopApi();
    if (!desktop) throw new Error('请在桌面客户端测试模型连接。');
    await desktop.testConnection();
  };
  const finishGatewaySetup = () => {
    clearModelPending();
    setDemoMode(false);
    setDemoMessages([]);
    setKeyDialog(false);
    if (!modelSettings?.hasKey || modelCheckPending) setView('studio');
    setToast('离线授权已激活 · 模型连接成功');
  };
  const saveGatewayKey = async (
    key: string,
    endpoint: Pick<LocalSettings, 'apiBaseUrl' | 'modelName'>,
  ) => {
    const runtime = api();
    if (!runtime) throw new Error('网关设置尚未就绪，请刷新后重试。');
    const model = await runtime.saveSettings({
      ...settings,
      ...endpoint,
      apiKey: key.trim(),
    });
    markModelPending();
    applyModel(model);
    await testGatewayKey();
  };

  const [rows, setRows] = useState(emptyRows);
  const [selectedSources, setSources] = useState<string[]>([]);
  const [strategyIds, setStrategies] = useState<string[]>([]);
  const [taskId, setTaskId] = useState('');
  const request = useRef('');
  const currentMode = useRef(entity);
  const origin = useRef<Pick<ChatSession, 'originTopicId' | 'originPlanEntryId' | 'sourceRefs'>>({});
  const refresh = useCallback(async () => {
    const result = await readRows(entity);
    if (entity === currentMode.current) setRows(result);
  }, [entity, gatewayReady]);
  useEffect(() => {
    if (gatewayReady) localStorage.setItem('cw-mode', entity);
    if (entity !== currentMode.current) {
      currentMode.current = entity;
      setRows(emptyRows);
      setSources([]);
      setStrategies([]);
      setSkillInput('');
      setSkillOutput('');
      setSkillRecipient('');
      setInspiration('');
      setInput('');
      setSearch('');
      setSelectedDraft(null);
      setDraftEntityFilter('ALL');
      setMessages([]);
      setAttachments([]);
      setReviewed(false);
      origin.current = {};
      if (view === 'interview' || (view === 'skills' && entity === 'PERSONAL')) setView('home');
    }
  }, [entity, gatewayReady]);
  useEffect(() => {
    if (!existingOnly) localStorage.setItem('cw-page', view);
    void refresh().catch(() => setToast('资料读取失败，请重试'));
  }, [refresh, view, existingOnly]);
  useEffect(() => {
    setStrategies((ids) =>
      ids.filter((id) => rows.writingStrategies.some((s) => s.isEnabled && s.id === id)),
    );
  }, [rows.writingStrategies]);
  const publicKb =
    activeKb?.entityType === entity && activeKb.reviewed && activeKb.l1PublicContent ? activeKb : null;
  const go: CreativeContext['go'] = (page) => {
    if (page === 'settings') {
      setSettingsOpen(true);
      return;
    }
    if (page !== view && !canLeave()) return;
    if (page === 'project' || page === 'writing' || destinations.some(([id]) => id === page))
      setAdvancedOpen(true);
    if (request.current) void desktopApi()?.cancelGeneration(request.current);
    setPurpose('public');
    setSkill(undefined);
    if (page === 'library') {
      setSelectedDraft(null);
      void refreshLocal().catch(() => setToast('文稿刷新失败，请重试'));
      setSearch('');
      setDraftFilter('ALL');
      setDraftEntityFilter('ALL');
      setDraftStatusFilter('ALL');
    }
    setView(page);
  };
  function switchLayout() {
    const returnToStudio = !classroom && view !== 'studio' && view !== 'library' &&
      !classroomTools.some(([page]) => page === view);
    if (returnToStudio && !canLeave()) return;
    if (returnToStudio) {
      setPurpose('public');
      setSkill(undefined);
      setView('studio');
    }
    localStorage.setItem('cw-layout', classroom ? 'full' : 'classroom');
    setClassroom(!classroom);
  }
  const reloadProject = useCallback(() => {
    void Promise.all([refreshLocal(), refresh()]).catch(() => setToast('请重新载入项目'));
  }, [refreshLocal, refresh]);
  const ctx: CreativeContext = {
    classroom,
    onProjectWrite:
      !classroom && entity === 'PERSONAL' && enabled
        ? (topicId, planId) => {
            setWritingStart({ topicId, planId });
            go('writing');
          }
        : undefined,
    mode: entity,
    kb: publicKb,
    rows: currentMode.current === entity ? rows : emptyRows,
    enabled: !!license?.ok && !existingOnly,
    busy: busy || !!taskId,
    selected: selectedSources,
    select: setSources,
    refresh,
    toast: setToast,
    go,
    async run(task, input) {
      const desktop = desktopApi();
      if (!desktop || !license?.ok) throw Error('请先激活桌面客户端');
      if (request.current || busy) throw Error('当前任务还在进行中');
      if (!task.startsWith('search') && !modelSettings?.hasKey) {
        setSettingsOpen(true);
        throw Error('请先配置模型 API Key');
      }
      const requestId = uid();
      request.current = requestId;
      setTaskId(requestId);
      try {
        const result = await desktop.creativeTask({
          task,
          input,
          requestId,
          mode: entity,
          kbId: publicKb?.id,
          kbRevision: publicKb?.updatedAt,
        });
        assertCurrent(owner);
        if (currentMode.current !== entity) throw Error('已切换主体，已取消');
        return result;
      } catch (e) {
        throw Error((e as Error).message.replace(/^Error invoking remote method .*?: Error: /, ''));
      } finally {
        request.current = '';
        setTaskId('');
      }
    },
    async mount(doc) {
      const desktop = desktopApi();
      if (!desktop || entity !== 'PERSONAL' || !license?.ok) throw Error('请在个人工作区挂载');
      const preview = await desktop.previewKnowledge(doc, 'PERSONAL');
      if (preview.entityType !== 'PERSONAL' || preview.l1PublicContent !== doc.text.trim())
        throw Error('请移除企业分区或私有内容后重试');
      const saved = await desktop.saveKnowledge({ ...doc, confirmFullText: true }, 'PERSONAL');
      await db.transaction('rw', db.knowledgeBases, async () => {
        await db.knowledgeBases.where('workspaceId').equals(workspaceId).modify({ isActive: false });
        await db.knowledgeBases.add({ ...saved, isActive: true });
      });
      if (currentMode.current === entity) {
        setActiveKb(saved);
        setKnowledge(
          await db.knowledgeBases
            .where('workspaceId')
            .equals(workspaceId)
            .reverse()
            .sortBy('updatedAt'),
        );
      }
      return saved;
    },
    async exportMd(name, text) {
      await exportText(name, text, 'md');
    },
    async start(item) {
      if (!belongs(item, entity) || !license?.ok || busy) return;
      const plan = 'planId' in item ? item : null;
      const topic = 'angle' in item ? item : rows.topicItems.find((t) => t.id === item.topicId);
      if (topic?.kind === 'IMPORTED' || topic?.materialId || plan?.parentMaterialIds?.length)
        return ctx.onProjectWrite?.(topic?.id ?? '', plan?.id);
      if (item.kbId !== publicKb?.id || item.kbRevision !== publicKb?.updatedAt) {
        if (!confirm('目前挂载的资料与原版本不同。继续使用当前知识库？取消后可返回重新生成。')) return;
      }
      const sources = item.sourceIds.map((id) => rows.sourceItems.find((x) => x.id === id));
      if (sources.some((s) => !s)) return setToast('来源已变化，请重新选择');
      const chosen = item.strategyIds.filter((id) =>
        rows.writingStrategies.some((s) => s.isEnabled && s.id === id),
      );
      if (chosen.length < item.strategyIds.length && !confirm('部分策略已停用，继续使用其余策略？'))
        return;
      const brief = [
        item.title,
        '创作目的：' + item.goal,
        topic && '切入角度：' + topic.angle,
        topic && '读者：' + topic.audience,
        topic && '读者价值：' + topic.value,
        topic?.missingFacts.length ? '待核实：' + topic.missingFacts.join('、') : '',
        ...sources.map(
          (s, i) =>
            '来源 [' +
            (i + 1) +
            '] ' +
            s!.title +
            ' · ' +
            (s!.verification === 'VERIFIED_DATE' ? s!.publishedAt : '日期未核实') +
            '\n' +
            s!.snippet +
            '\n' +
            (s!.url || ''),
        ),
      ]
        .filter(Boolean)
        .join('\n');
      if (input.trim() && !confirm('将用选题简报替换当前未发送的输入，是否继续？')) return;
      setStrategies(chosen);
      setPlatform(item.platformMode);
      setSession(null);
      setMessages([]);
      setDemoMessages([]);
      setInput(brief);
      setReviewed(false);
      setAttachments([]);
      origin.current = {
        originTopicId: topic?.id,
        originPlanEntryId: plan?.id,
        sourceRefs: item.sourceIds,
      };
      go('studio');
    },
  };

  const createSession = useCallback(
    async (scope: {
      entityMode: EntityMode;
      platformMode: ContentPlatformMode;
      kbId?: string;
      purpose: 'public' | 'internal';
      skill?: EnterpriseSkillId;
    }) => {
      let next: ChatSession;
      if (api()) next = await api()!.createSession(scope);
      else
        next = {
          id: uid(),
          title: '新建创作会话',
          entityMode: scope.entityMode,
          platformMode: scope.platformMode,
          kbId: scope.kbId,
          updatedAt: Date.now(),
        };
      assertCurrent(owner);
      next.workspaceId = workspaceId;
      if (scope.entityMode !== currentMode.current) throw Error('已切换工作区');
      if (scope.purpose === 'public') next = { ...next, ...origin.current };
      await db.sessions.put(next);
      setSession(next);
      setMessages([]);
      setSessions(
        await db.sessions.where('workspaceId').equals(workspaceId).reverse().sortBy('updatedAt'),
      );
      setReviewed(false);
      setAttachments([]);
      return next;
    },
    [],
  );

  useEffect(() => {
    if (!sessionMatchesScope) {
      setSession(null);
      setMessages([]);
    }
    setReviewed(false);
    setAttachments([]);
  }, [entity, activeKb?.id, platform, purpose, skill, sessionMatchesScope]);

  useEffect(() => {
    setDemoMessages([]);
  }, [entity, platform]);

  const strategyScope = JSON.stringify(strategyIds);
  useEffect(invalidateQuickRefine, [activeKb?.id, activeKb?.updatedAt, platform, purpose, skill, strategyScope]);

  useEffect(() => {
    if (!session) return;
    let current = true;
    void db.messages
      .where('sessionId')
      .equals(session.id)
      .filter((x) => x.workspaceId === workspaceId)
      .sortBy('createdAt')
      .then((items) => {
        if (current) setMessages(items);
      });
    return () => {
      current = false;
    };
  }, [session?.id]);

  const activate = async (e: FormEvent) => {
    e.preventDefault();
    setLicenseBusy(true);
    setActivationError('');
    try {
      const desktop = desktopApi();
      if (!desktop) throw new Error('静态预览不支持激活，请在 桌面客户端中输入激活码。');
      const next = await desktop.activate(activationCode.trim());
      if (!next.ok) setActivationError(next.reason);
      else {
        setLicense(next);
        setActivationCode('');
        setRenewing(false);
        setExistingOnly(false);
        setView('studio');
      }
    } catch (err) {
      setActivationError((err as Error).message);
    } finally {
      setLicenseBusy(false);
    }
  };

  const importKb = async (document: LocalDocument) => {
    if (!api()) {
      setToast('文件处理还未就绪，请稍后重试。');
      return;
    }
    try {
      const record = await api()!.previewKnowledge(document, entity);
      if (record.entityType !== entity) {
        await change(record.entityType, undefined, 'studio', false, document);
        return;
      }
      setKbPreview({ document, record, mode: record.entityType });
      setKbEditable(document.text);
      setKbDirty(false);
      setKbFullTextConfirmed(false);
    } catch (e) {
      setToast((e as Error).message || '无法解析文件，请检查文档内容');
    }
  };
  useEffect(() => {
    if (!gatewayReady || !authorized || !incomingKnowledge.current) return;
    const document = incomingKnowledge.current;
    incomingKnowledge.current = undefined;
    void importKb(document);
  }, [gatewayReady, authorized]);
  const pickKb = async () => {
    try {
      const desktop = desktopApi();
      if (desktop) {
        const doc = await desktop.pickDocument();
        if (doc) await importKb(doc);
      } else kbFileRef.current?.click();
    } catch (error) {
      setToast((error as Error).message);
    }
  };
  const handleKbFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const doc = api()
        ? await api()!.readDocument({ name: file.name, bytes })
        : { name: file.name, text: await file.text() };
      await importKb(doc);
    } catch (err) {
      setToast((err as Error).message || '读取文件失败');
    } finally {
      e.target.value = '';
    }
  };
  const saveKb = async () => {
    if (kbSaving) return;
    if (!api() || !kbPreview || kbDirty ||
        (kbPreview.record.requiresFullTextConfirmation && !kbFullTextConfirmed)) {
      setToast('内容已修改，请重新解析并检查知识库分区后再保存。');
      return;
    }
    setKbSaving(true);
    try {
      const doc = { ...kbPreview.document, text: kbEditable, confirmFullText: kbFullTextConfirmed };
      const saved = await api()!.saveKnowledge(doc, kbPreview.mode);
      assertCurrent(owner);
      await db.transaction('rw', db.knowledgeBases, async () => {
        await db.knowledgeBases.where('workspaceId').equals(workspaceId).modify({ isActive: false });
        await db.knowledgeBases.put({ ...saved, isActive: true });
      });
      setKbPreview(null);
      await refreshLocal(saved.entityType);
      setToast('知识库已保存并设为当前工作区');
    } catch (err) {
      setToast((err as Error).message || '知识库未保存');
    } finally {
      setKbSaving(false);
    }
  };
  const reparseKb = async () => {
    if (!api() || !kbPreview) return;
    try {
      const document = { ...kbPreview.document, text: kbEditable };
      await importKb(document);
    } catch (err) {
      setToast((err as Error).message || '重新解析失败');
    }
  };
  const selectKb = async (kb: KnowledgeBaseRecord) => {
    if (kb.id !== activeKb?.id) invalidateQuickRefine();
    await db.transaction('rw', db.knowledgeBases, async () => {
      await db.knowledgeBases.where('workspaceId').equals(workspaceId).modify({ isActive: false });
      await db.knowledgeBases.update(kb.id, { isActive: true });
    });
    setKnowledge(
      await db.knowledgeBases.where('workspaceId').equals(workspaceId).reverse().sortBy('updatedAt'),
    );
    setActiveKb({ ...kb, isActive: true });
    setEntity(kb.entityType);
    setReviewed(false);
  };
  const removeKb = async (kb: KnowledgeBaseRecord) => {
    if (!confirm(`删除本机知识库“${kb.name}”？关联会话仍保留，但后续不会再挂载该库。`)) return;
    await api()?.removeKnowledge(kb.id);
    await db.knowledgeBases.delete(kb.id);
    if (activeKb?.id === kb.id) setActiveKb(null);
    await refreshLocal();
  };

  const addAttachment = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files || [])];
    if (files.length) invalidateQuickRefine();
    const docs: LocalDocument[] = [];
    for (const file of files) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        docs.push(
          api()
            ? await api()!.readDocument({ name: file.name, bytes })
            : { name: file.name, text: await file.text() },
        );
      } catch (err) {
        setToast(`${file.name} 无法读取：${(err as Error).message}`);
      }
    }
    setAttachments((a) => [...a, ...docs]);
    setReviewed(false);
    e.target.value = '';
  };
  const sendMessage = async (
    text = input,
    quickRefine: boolean | (typeof quickRefineActions)[keyof typeof quickRefineActions] = false,
  ) => {
    const value = text.trim();
    if (!value || busy) return;
    if (!authorized) {
      setToast('软件未激活。请从激活入口完成离线授权。');
      return;
    }
    const quickAction = typeof quickRefine === 'string' && attachments.length === 0
      ? quickRefine
      : undefined;
    if (demoMode) {
      const content = demoCopy(platform);
      const createdAt = Date.now();
      setDemoMessages([
        {
          id: uid(),
          sessionId: 'local-demo',
          role: 'user',
          content: value,
          createdAt,
        },
        {
          id: uid(),
          sessionId: 'local-demo',
          role: 'assistant',
          content,
          cards: parseOutputToCards(content),
          createdAt: createdAt + 1,
        },
      ]);
      if (!quickRefine) {
        setInput('');
        setAttachments([]);
      }
      return;
    }
    const runtime = api();
    if (!modelSettings?.hasKey || modelCheckPending || !runtime) {
      setKeyDialog(true);
      return;
    }
    if (entity === 'ENTERPRISE' && activeKb && !activeKb.l1PublicContent.trim()) {
      setToast('企业知识库尚无可用的已审核 L1 区，请修订知识库分区后再发送。');
      return;
    }
    setBusy(true);
    let unsubscribe: (() => void) | undefined;
    let assistant: ChatMessage | undefined;
    const requestId = uid();
    try {
      const current =
        sessionMatchesScope && session
          ? session
          : await createSession({
              entityMode: entity,
              platformMode: platform,
              kbId: activeKb?.id,
              purpose,
              skill,
            });
      const userMsg: ChatMessage = {
        id: uid(),
        sessionId: current.id,
        workspaceId,
        role: 'user',
        content: value,
        createdAt: Date.now(),
      };
      assistant = {
        id: uid(),
        sessionId: current.id,
        workspaceId,
        role: 'assistant',
        content: '',
        createdAt: Date.now() + 1,
      };
      const assistantId = assistant.id;
      if (entity !== currentMode.current) return;
      await db.messages.bulkPut([userMsg, assistant]);
      setMessages((m) => [
        ...m.filter(
          (item) => item.sessionId === current.id && item.id !== userMsg.id && item.id !== assistantId,
        ),
        userMsg,
        assistant!,
      ]);
      if (!quickRefine) setInput('');
      unsubscribe = runtime.onChunk((incomingId, chunk) => {
        if (incomingId === requestId)
          setMessages((items) =>
            items.map((m) => (m.id === assistantId ? { ...m, content: chunk } : m)),
          );
      });
      const full = await runtime.generate({
        requestId,
        sessionId: current.id,
        input: quickAction ? '' : value,
        ...(quickAction ? { quickRefine: quickAction } : {}),
        strategyIds,
        attachments,
        reviewed: true,
        ...(purpose === 'internal' && l2Recipient.trim() ? { l2Recipient: l2Recipient.trim() } : {}),
      });
      refreshGateway();
      if (entity !== currentMode.current) return;
      const cards = parseOutputToCards(full);
      const result = { ...assistant, content: full, cards };
      setMessages((items) => items.map((m) => (m.id === assistantId ? result : m)));
      assertCurrent(owner);
      await db.messages.put(result);
      const updated = {
        ...current,
        strategyRefs: strategyIds,
        title: ['新会话', '新建创作会话'].includes(current.title) ? value.slice(0, 18) : current.title,
        updatedAt: Date.now(),
      };
      await db.transaction('rw', [db.sessions, db.planEntries, db.topicItems], async () => {
        await db.sessions.put(updated);
        const linked = { sessionId: current.id, updatedAt: Date.now() };
        if (current.originPlanEntryId)
          await db.planEntries
            .where('id')
            .equals(current.originPlanEntryId)
            .filter((p) => belongs(p, entity))
            .modify(linked);
        if (current.originTopicId)
          await db.topicItems
            .where('id')
            .equals(current.originTopicId)
            .filter((t) => belongs(t, entity))
            .modify(linked);
      });
      setSession(updated);
      setSessions((all) => [updated, ...all.filter((s) => s.id !== updated.id)]);
      if (!quickRefine || attachments.length > 0) {
        setAttachments([]);
        setReviewed(false);
      }
    } catch (err) {
      if (entity !== currentMode.current) return;
      const errorText = `请求未完成：${(err as Error).message || '请检查设置后重试'}`;
      setToast(errorText);
      if (!quickRefine) setInput((current) => current || value);
      if (assistant && owner.epoch === currentScope().epoch) {
        const failed = { ...assistant, content: errorText };
        setMessages((items) => items.map((m) => (m.id === failed.id ? failed : m)));
        await db.messages.put(failed);
      }
    } finally {
      unsubscribe?.();
      setBusy(false);
    }
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage();
  };

  const saveAsset = async (card: OutputCard) => {
    const asset: DraftAsset = {
      id: uid(),
      title: card.title,
      platform: card.platform === 'META' ? 'ALL_IN_ONE' : card.platform,
      entityType: entity,
      workspaceId,
      content: card.content,
      status: 'DRAFT',
      isStarred: false,
      charCount: card.charCount,
      updatedAt: Date.now(),
    };
    try {
      await archive([asset], demoMode ? null : session);
    } catch {
      return setToast('归档失败，请重试');
    }
    setDrafts((d) => [asset, ...d]);
    setToast('已存入文稿资产库');
  };
  const saveCards = async (cards: OutputCard[]) => {
    const rows: DraftAsset[] = [];
    for (const platform of ['MOMENTS', 'ARTICLE', 'VIDEO', 'META'] as const) {
      const group = cards.filter((card) => card.platform === platform);
      if (!group.length) continue;
      const content = group.map((card) => `### ${card.title}\n\n${card.content}`).join('\n\n');
      rows.push({
        id: uid(),
        title: group[0].title,
        platform: platform === 'META' ? 'ALL_IN_ONE' : platform,
        entityType: entity,
        workspaceId,
        content,
        status: 'DRAFT',
        isStarred: false,
        commentHook: group.find((card) => card.cardType === 'MOMENTS_COMMENT')?.content,
        cleanVoiceover: group.find((card) => card.cardType === 'VIDEO_CLEAN_VOICEOVER')?.content,
        charCount: group.reduce((count, card) => count + card.charCount, 0),
        updatedAt: Date.now(),
      });
    }
    if (!rows.length) return;
    try {
      await archive(rows, demoMode ? null : session);
      setDrafts((current) => [...rows, ...current]);
      setToast(`已存入 ${rows.length} 份文稿`);
    } catch (error) {
      setToast((error as Error).message || '文稿归档失败');
    }
  };
  const saveInspiration = async (e: FormEvent) => {
    e.preventDefault();
    const text = inspiration.trim();
    if (!text) return;
    const row: InspirationItem = {
      workspaceId,
      id: uid(),
      text,
      isConverted: false,
      entityMode: entity,
      createdAt: Date.now(),
    };
    await db.inspirations.put(row);
    setInspirations((all) => [row, ...all]);
    setInspiration('');
    setCaptureOpen(false);
    setToast('灵感已保存到本机');
  };
  const useInspiration = async (item: InspirationItem) => {
    setPurpose('public');
    setSkill(undefined);
    setReviewed(false);
    setInput(item.text);
    setView('studio');
    await db.inspirations.update(item.id, { isConverted: true });
    setInspirations((all) => all.map((x) => (x.id === item.id ? { ...x, isConverted: true } : x)));
  };
  const copy = async (text: string, success = '已复制') => {
    try {
      if (api()) await api()!.copy(text);
      else await navigator.clipboard.writeText(text);
      setToast(success);
    } catch {
      setToast('复制失败，请检查剪贴板权限');
    }
  };
  const copyVoiceover = (text: string) => {
    const cleaned = voiceoverCopy(text);
    if (!cleaned.content) {
      setToast('这张卡片没有可复制的口播正文。');
      return;
    }
    void copy(cleaned.content, cleaned.toast);
  };
  const exportText = async (
    name: string,
    text: string,
    format: 'md' | 'docx' | 'json',
    row?: DraftAsset,
  ) => {
    try {
      if (row && desktopApi() && format !== 'json')
        await desktopApi()!.exportDraft(row.id, row.updatedAt, format);
      else if (api()) await api()!.exportFile(name, text, format);
      else if (format === 'docx') {
        setToast('静态预览不生成伪 DOCX 文件，请使用 桌面客户端导出 Word。');
      } else {
        const blob = new Blob([text], {
          type: format === 'json' ? 'application/json' : 'text/markdown',
        });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `${name}.${format}`;
        link.click();
        URL.revokeObjectURL(link.href);
      }
    } catch (err) {
      setToast((err as Error).message || '导出失败');
    }
  };
  const exportAllLocal = async () => {
    if (desktopApi()) {
      try {
        await desktopApi()!.backup('all');
      } catch (e) {
        setToast((e as Error).message);
      }
      return;
    }
    const [knowledgeBases, allSessions, messages, draftAssets, allInspirations] = await Promise.all([
      db.knowledgeBases.toArray(),
      db.sessions.toArray(),
      db.messages.toArray(),
      db.draftAssets.toArray(),
      db.inspirations.toArray(),
    ]);
    if (!confirm('本地备份包含两个工作区、内部资料及完整私有访谈，请妥善保管。继续导出？')) return;
    const extra = Object.fromEntries(
      await Promise.all(Object.keys(emptyRows).map(async (k) => [k, await db.table(k).toArray()])),
    );
    await exportText(
      '文案工作台本地备份',
      JSON.stringify(
        {
          ...extra,
          knowledgeBases,
          sessions: allSessions,
          messages,
          draftAssets,
          inspirations: allInspirations,
        },
        null,
        2,
      ),
      'json',
    );
  };
  const filteredDrafts = useMemo(
    () =>
      drafts.filter(
        (d) =>
          (existingOnly || d.entityType === entity) &&
          (draftFilter === 'ALL' || d.platform === draftFilter) &&
          (draftEntityFilter === 'ALL' || d.entityType === draftEntityFilter) &&
          (draftStatusFilter === 'ALL' ||
            (draftStatusFilter === 'STARRED' ? d.isStarred : d.status === draftStatusFilter)) &&
          `${d.title} ${d.content}`.toLowerCase().includes(search.toLowerCase()),
      ),
    [entity, existingOnly, drafts, draftFilter, draftEntityFilter, draftStatusFilter, search],
  );
  const latestCards =
    [...visibleMessages].reverse().find((m) => m.role === 'assistant' && m.cards?.length)?.cards || [];
  const visibleSessions = sessions.filter(
    (s) =>
      s.entityMode === entity &&
      (s as ScopedSession).purpose !== 'internal' &&
      s.title.toLowerCase().includes(search.toLowerCase()),
  );
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const yesterdayStart = todayStart.getTime() - 24 * 60 * 60 * 1000;
  const sessionGroups = [
    {
      title: '今天',
      rows: visibleSessions.filter((s) => s.updatedAt >= todayStart.getTime()),
    },
    {
      title: '昨天',
      rows: visibleSessions.filter(
        (s) => s.updatedAt >= yesterdayStart && s.updatedAt < todayStart.getTime(),
      ),
    },
    {
      title: '更早',
      rows: visibleSessions.filter((s) => s.updatedAt < yesterdayStart),
    },
  ].filter((g) => g.rows.length);
  const renameSession = async (item: ChatSession) => {
    const title = prompt('为会话命名', item.title)?.trim();
    if (!title || title === item.title) return;
    assertCurrent(owner);
    const next = { ...item, title: title.slice(0, 80), updatedAt: Date.now() };
    await db.sessions.put(next);
    setSessions((all) => all.map((s) => (s.id === next.id ? next : s)));
    if (session?.id === next.id) setSession(next);
  };
  const savePreference = async () => {
    if (!api() || !activeKb) {
      setToast('请先在 桌面端挂载知识库');
      return;
    }
    const text = prompt('记录一条长期表达偏好');
    if (!text?.trim()) return;
    try {
      const updated = await api()!.savePreference(activeKb.id, text.trim());
      await db.knowledgeBases.put({ ...updated, isActive: true });
      setActiveKb({ ...updated, isActive: true });
      await refreshLocal();
      await createSession({
        entityMode: entity,
        platformMode: platform,
        kbId: updated.id,
        purpose,
        skill,
      });
      setToast('偏好已记录。知识库已标为待审核，请重新检查后再发出。');
    } catch (err) {
      setToast((err as Error).message || '偏好保存失败');
    }
  };
  const openSession = (item: ChatSession) => {
    if (item.id !== session?.id) invalidateQuickRefine();
    origin.current = {
      originTopicId: item.originTopicId,
      originPlanEntryId: item.originPlanEntryId,
      sourceRefs: item.sourceRefs,
    };
    setStrategies(
      (item.strategyRefs ?? []).filter((id) =>
        rows.writingStrategies.some((s) => s.isEnabled && s.id === id),
      ),
    );
    setInput('');
    setSession(item);
    setEntity(item.entityMode);
    setPlatform(item.platformMode);
    setPurpose((item as ScopedSession).purpose || 'public');
    setSkill((item as ScopedSession).skill);
    setReviewed(false);
    const linked = knowledge.find((kb) => kb.id === item.kbId);
    if (linked) setActiveKb(linked);
    else setActiveKb(null);
  };

  const runSkill = async () => {
    if (!authorized) {
      setToast('软件未激活。请从激活入口完成离线授权。');
      return;
    }
    if (!skillInput.trim()) {
      setToast('请先输入需要分析的内容');
      return;
    }
    if (demoMode) {
      setSkillOutput(demoSkill(skill ?? 'MEETING_ACTION'));
      return;
    }
    const runtime = api();
    if (!modelSettings?.hasKey || modelCheckPending || !runtime) {
      setKeyDialog(true);
      return;
    }
    if (!reviewed) {
      setToast('请确认输入内容适合发送给当前模型服务');
      return;
    }
    const chosen = skill ?? 'MEETING_ACTION';
    const needsL2Consent =
      (chosen !== 'MEETING_ACTION' && Boolean(activeKb?.l2InternalContent.trim())) ||
      /^#{1,6}\s*(?:[一二三四五六七八九十〇零\d]+[、.．)）]?\s*)?L2\s*[-—：:].*$/im.test(skillInput);
    if (
      needsL2Consent &&
      (!skillRecipient.trim() || skillRecipient.trim() !== settings.apiBaseUrl.trim())
    ) {
      setToast('请填写并核对模型服务接收方地址');
      return;
    }
    const requestId = uid();
    setBusy(true);
    setSkillOutput('');
    const off = runtime.onChunk((id, chunk) => {
      if (id === requestId) setSkillOutput(chunk);
    });
    try {
      const skillSession = await createSession({
        entityMode: 'ENTERPRISE',
        platformMode: 'ALL_IN_ONE',
        kbId: activeKb?.entityType === 'ENTERPRISE' ? activeKb.id : undefined,
        purpose: 'internal',
        skill: chosen,
      });
      const result = await runtime.generate({
        requestId,
        sessionId: skillSession.id,
        input: skillInput,
        attachments: [],
        reviewed: true,
        l2Recipient: skillRecipient.trim() || undefined,
        stance: chosen === 'CONTRACT_AUDIT' ? contractStance : undefined,
      });
      refreshGateway();
      const createdAt = Date.now();
      await db.messages.bulkPut([
        {
          id: uid(),
          sessionId: skillSession.id,
          workspaceId,
          role: 'user',
          content: skillInput,
          createdAt,
        },
        {
          id: uid(),
          sessionId: skillSession.id,
          workspaceId,
          role: 'assistant',
          content: result,
          createdAt: createdAt + 1,
        },
      ]);
      const updated = {
        ...skillSession,
        title: skillInput.slice(0, 18),
        updatedAt: createdAt,
      };
      await db.sessions.put(updated);
      setSessions((all) => [updated, ...all.filter((item) => item.id !== updated.id)]);
      if (currentMode.current === 'ENTERPRISE') setSkillOutput(result);
    } catch (e) {
      if (currentMode.current === 'ENTERPRISE') setSkillOutput(`请求未完成：${(e as Error).message}`);
    } finally {
      off();
      setBusy(false);
    }
  };

  if (enabled && !license)
    return (
      <div className="license-loading">
        <div className="brand-mark">
          <MessageSquareText size={18} />
        </div>
        <p>正在读取本机授权状态…</p>
      </div>
    );
  if (enabled && license && (!license.ok || renewing) && !existingOnly)
    return (
      <ActivationPage
        deviceCode={deviceCode}
        code={activationCode}
        setCode={setActivationCode}
        error={activationError || (!license.ok ? license.reason : '')}
        busy={licenseBusy}
        onSubmit={activate}
        onCopy={() => void copy(deviceCode)}
        onSettings={() => setSettingsOpen(true)}
        onExisting={() => {
          setExistingOnly(true);
          setView('library');
        }}
        exportAll={() => void exportAllLocal()}
        copy={copy}
        settingsOpen={settingsOpen}
        closeSettings={() => setSettingsOpen(false)}
        settings={settings}
        modelSettings={modelSettings}
        onModelSaved={applySettingsSave}
        apiKeyDraft={apiKeyDraft}
        setApiKeyDraft={setApiKeyDraft}
      />
    );

  return (
    <div className="app-frame">
      <header className="topbar">
        <div className="brand-lockup">
          <div className="brand-mark">
            <MessageSquareText size={18} />
          </div>
          <div>
            <strong>文案工作台</strong>
            <span>{classroom ? '课堂版' : '完整版'}</span>
          </div>
        </div>
        {!existingOnly && (
          <div className="mode-control" aria-label="工作主体">
            <button
              className={entity === 'PERSONAL' ? 'selected' : ''}
              onClick={() => {
                if (entity !== 'PERSONAL')
                  setActiveKb(knowledge.find((k) => k.entityType === 'PERSONAL' && k.isActive) ?? null);
                if (view === 'skills') setView('home');
                setEntity('PERSONAL');
                setPurpose('public');
                setSkill(undefined);
              }}
            >
              个人 IP
            </button>
            <button
              className={entity === 'ENTERPRISE' ? 'selected' : ''}
              onClick={() => {
                if (entity !== 'ENTERPRISE')
                  setActiveKb(
                    knowledge.find((k) => k.entityType === 'ENTERPRISE' && k.isActive) ?? null,
                  );
                if (view === 'skills') setView('home');
                setEntity('ENTERPRISE');
                setPurpose('public');
                setSkill(undefined);
              }}
            >
              企业官号
            </button>
          </div>
        )}
        {existingOnly && (
          <div className="mode-control" aria-label="查阅主体">
            {(['PERSONAL', 'ENTERPRISE'] as const).map((mode) => (
              <button
                key={mode}
                className={mode === entity ? 'selected' : ''}
                onClick={() => {
                  if (mode !== entity)
                    void change(mode, undefined, 'library', true).catch(() =>
                      setToast('切换失败，请重试'),
                    );
                }}
              >
                {mode === 'PERSONAL' ? '个人 IP' : '企业官号'}
              </button>
            ))}
          </div>
        )}
        {enabled && entity === 'PERSONAL' && (!classroom || existingOnly || workspaceId !== defaultId(entity)) && (
          <ProjectPicker
            readOnly={existingOnly}
            switchTo={async (id) => {
              if (
                !existingOnly &&
                (input.trim() || inspiration.trim() || attachments.length) &&
                !confirm('切换项目会清空未发送的输入和临时附件，继续？')
              )
                return;
              try {
                await change(entity, id, existingOnly ? 'library' : classroom ? 'studio' : 'home', existingOnly);
              } catch (e) {
                setToast((e as Error).message);
              }
            }}
          />
        )}
        {!existingOnly && !classroom && (
          <button className="enterprise-trigger" onClick={() => setEnterpriseOpen(true)}>
            <Building2 size={15} />
            企业协同版
          </button>
        )}
        {!existingOnly && entity === 'ENTERPRISE' && (
          <div className="shield-badge">
            <ShieldCheck size={14} />
            L1 对外素材
          </div>
        )}
        {!existingOnly && (!classroom || captureOpen) && (
          <form className="quick-capture" onSubmit={saveInspiration}>
            <Lightbulb size={16} />
            <input
              id="quick-idea"
              value={inspiration}
              onChange={(e) => setInspiration(e.target.value)}
              placeholder="记下一条灵感，回车保存"
              aria-label="灵感胶囊"
            />
            <button title="保存灵感">
              <Plus size={16} />
            </button>
          </form>
        )}
        <div className="top-actions">
          {!classroom && enabled && (
            <span className="shortcut">
              {displayShortcut(settings.globalShortcut, isMac)
                .split('+')
                .map((key, index) => (
                  <kbd key={index}>{key}</kbd>
                ))}
              <span>呼出</span>
            </span>
          )}
          {!enabled && (
            <span className="pwa-install-hint">点击浏览器地址栏可安装到桌面</span>
          )}
          {enabled && (
            <button className="license-chip" onClick={() => setSettingsOpen(true)}>
              <span className="status-dot" />
              {authorized ? '已激活' : '授权状态'}
              <ChevronDown size={13} />
            </button>
          )}
          {!existingOnly && enabled && (
            <button className="token-trigger" onClick={() => setKeyDialog(true)}>
              <KeyRound size={15} />
              {modelSettings?.keyHint || '绑定模型 Key'}
            </button>
          )}
          {!classroom && (
            <button className="icon-button" onClick={() => setSettingsOpen(true)} aria-label="打开设置">
              <Settings2 size={18} />
            </button>
          )}
        </div>
      </header>
      {demoMode && !existingOnly && (
        <div className="preview-ribbon">
          <CircleHelp size={15} />
          本地演示 · 文案台使用示例结果，已保存资料留在本机。
          {enabled && (
            <button className="gateway-link" onClick={() => setKeyDialog(true)}>
              绑定专属 Key
            </button>
          )}
        </div>
      )}
      {existingOnly && (
        <div className="preview-ribbon">
          <LockKeyhole size={15} />
          当前仅开放已有资料查阅与导出、系统设置和重新激活。
        </div>
      )}
      <div className="workspace-shell">
        <nav className="nav-rail" aria-label="主导航">
          {!existingOnly && (
            <button
              className={view === 'studio' ? 'active' : ''}
              onClick={() => {
                go('studio');
              }}
            >
              <WandSparkles size={19} />
              <span>{classroom ? '写文案' : '三端文案工作台'}</span>
            </button>
          )}
          {classroom && !existingOnly && classroomTools.map(([page, label, Icon]) => (
            <button key={page} className={view === page ? 'active' : ''} onClick={() => go(page)}>
              <Icon size={18} />
              <span>{page === 'discovery' ? '热点搜索' : label}</span>
            </button>
          ))}
          <button className={view === 'library' ? 'active' : ''} onClick={() => go('library')}>
            <Archive size={19} />
            <span>文稿资产库</span>
          </button>
          {!existingOnly && !classroom && (
            <>
              <button
                className="advanced-nav-toggle"
                aria-controls="advanced-navigation"
                aria-expanded={advancedOpen}
                onClick={() => setAdvancedOpen((open) => !open)}
              >
                <ChevronDown size={15} className={advancedOpen ? 'advanced-chevron open' : 'advanced-chevron'} />
                <span>进阶创作</span>
              </button>
              <div className="advanced-nav" id="advanced-navigation" hidden={!advancedOpen}>
                {destinations.map(([page, label, Icon]) =>
                  page === 'interview' && entity !== 'PERSONAL' ? null : (
                    <button key={page} className={view === page ? 'active' : ''} onClick={() => go(page)}>
                      <Icon size={18} />
                      <span>{label}</span>
                    </button>
                  ),
                )}
                {enabled && entity === 'PERSONAL' && (
                  <>
                    <button className={view === 'project' ? 'active' : ''} onClick={() => go('project')}>
                      <Folders size={18} />
                      <span>项目资料</span>
                    </button>
                    <button
                      className={view === 'writing' ? 'active' : ''}
                      onClick={() => {
                        if (view === 'writing') return;
                        setWritingStart({});
                        go('writing');
                      }}
                    >
                      <NotebookPen size={18} />
                      <span>项目创作</span>
                    </button>
                  </>
                )}
              </div>
            </>
          )}
          <div className="rail-bottom">
            <button onClick={() => setSettingsOpen(true)} aria-label="系统设置">
              <Settings2 size={19} />
              <span>设置</span>
            </button>
          </div>
        </nav>

        {enabled && !existingOnly && entity === 'PERSONAL' && view === 'project' && (
          <section className="project-page">
            <div className="project-actions">
              <button
                className="outline-button"
                onClick={() => {
                  setWritingStart({ initialTab: 'policy' });
                  go('writing');
                }}
              >
                审核材料与创作规则
              </button>
              <button
                className="primary-button"
                onClick={() => {
                  setWritingStart({});
                  go('writing');
                }}
              >
                进入项目创作
              </button>
            </div>
            <DirectoryPanel onChange={reloadProject} />
          </section>
        )}
        {enabled && !existingOnly && entity === 'PERSONAL' && view === 'writing' && (
          <WritingPanel
            {...writingStart}
            onChange={reloadProject}
            interviews={rows.kbInterviews.filter(
              (i) => i.kbId && i.kbId === publicKb?.id && i.kbRevision === publicKb?.updatedAt,
            )}
          />
        )}
        {!existingOnly && destinations.some(([page]) => page === view) && (
          <Creative
            key={entity + view}
            ctx={ctx}
            page={view}
            drafts={drafts.filter((x) => x.entityType === entity)}
            ideas={inspirations.filter((x) => (x.entityMode ?? 'PERSONAL') === entity)}
          />
        )}
        {view === 'studio' && !existingOnly && (
          <main className={`studio-layout${outputCollapsed ? ' output-collapsed' : ''}`}>
            <aside className="left-panel">
              <div className="panel-heading">
                <div>
                  <span className="eyebrow">本地工作区</span>
                  <h2>工作区</h2>
                </div>
                <button
                  className="small-icon"
                  onClick={() => {
                    origin.current = {};
                    setInput('');
                    void createSession({
                      entityMode: entity,
                      platformMode: platform,
                      kbId: activeKb?.id,
                      purpose,
                      skill,
                    });
                  }}
                  title="新建会话"
                >
                  <Plus size={17} />
                </button>
              </div>
              <section className="kb-section">
                <div className="section-row">
                  <span className="section-label">知识库</span>
                  {activeKb && <button className="text-action" onClick={() => void pickKb()}>
                    <Upload size={14} />
                    重新导入
                  </button>}
                </div>
                {!classroom && entity === 'PERSONAL' && (
                  <button className="text-action" onClick={() => go('interview')}>
                    个人知识库访谈
                  </button>
                )}
                <input
                  ref={kbFileRef}
                  className="sr-only"
                  type="file"
                  accept=".md,.txt,.docx"
                  onChange={handleKbFile}
                />
                <div
                  className="kb-picker"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e: DragEvent<HTMLDivElement>) => {
                    e.preventDefault();
                    const f = e.dataTransfer.files[0];
                    if (f) void handleDroppedFile(f);
                  }}
                >
                  {activeKb ? (
                    <>
                      <div className="kb-file-icon">
                        <FileText size={17} />
                      </div>
                      <div className="kb-summary">
                        <strong>{activeKb.name}</strong>
                        <span>
                          {activeKb.entityType === 'ENTERPRISE' ? '企业资料' : '个人资料'} · 本机保存
                        </span>
                      </div>
                      <span className="kb-ready-label">已挂载</span>
                    </>
                  ) : (
                    <button className="empty-kb" onClick={() => void pickKb()}>
                      <Upload size={17} />
                      <span>导入知识库</span>
                      <small>MD、TXT 或 DOCX</small>
                    </button>
                  )}
                </div>
                {activeKb && (
                  <>
                    <div className="kb-trust">
                      <ShieldCheck size={14} />
                      <span>
                        {activeKb.entityType === 'ENTERPRISE'
                          ? activeKb.l1PublicContent
                            ? `L1 区已审核 · 屏蔽 ${activeKb.blockedCharCount.toLocaleString()} 字符`
                            : '分区待修订 · 对外发送已锁定'
                          : '个人资料已挂载 · 发送前仍需逐次确认'}
                      </span>
                    </div>
                    <button
                      className="text-action kb-review-link"
                      onClick={() =>
                        void importKb({
                          name: activeKb.fileName,
                          text: activeKb.rawContent,
                        })
                      }
                    >
                      查看或重新审核资料
                    </button>
                    <details className="dna-details">
                      <summary>查看资料摘要和隔离规则</summary>
                      <div className="dna-grid">
                        {dnaLabels.map(([k, label]) => (
                          <div key={k}>
                            <span>{label}</span>
                            <p>{activeKb.dna[k] || '未填写'}</p>
                          </div>
                        ))}
                      </div>
                      <p className="privacy-note">
                        分区是输入隔离措施，不是防泄密保证。请核对内容、接收方和模型服务条款。
                      </p>
                    </details>
                  </>
                )}
                {knowledge.some((k) => k.entityType === entity) && (
                  <label className="select-wrap">
                    <span className="sr-only">切换知识库</span>
                    <select
                      value={activeKb?.id || ''}
                      onChange={(e) => {
                        const kb = knowledge.find((x) => x.id === e.target.value);
                        if (kb) void selectKb(kb);
                        else if (activeKb) {
                          void db.knowledgeBases.update(activeKb.id, {
                            isActive: false,
                          });
                          setKnowledge((items) =>
                            items.map((item) =>
                              item.id === activeKb.id ? { ...item, isActive: false } : item,
                            ),
                          );
                          setActiveKb(null);
                        }
                      }}
                    >
                      <option value="">不挂载知识库</option>
                      {knowledge
                        .filter((k) => k.entityType === entity)
                        .map((kb) => (
                          <option value={kb.id} key={kb.id}>
                            {kb.name} · {kb.entityType === 'ENTERPRISE' ? '企业' : '个人'}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
                {activeKb && (
                  <button className="subtle-delete" onClick={() => void removeKb(activeKb)}>
                    <Trash2 size={13} />
                    移除当前知识库
                  </button>
                )}
              </section>
              <div className="sidebar-divider" />
              <div className="section-row session-title">
                <span className="section-label">创作会话</span>
                <span className="count-pill">{sessions.length}</span>
              </div>
              <div className="session-search">
                <SearchIcon />
                <input
                  placeholder="搜索会话"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <div className="sessions-list">
                {sessionGroups.map((group) => (
                  <section className="session-group" key={group.title}>
                    <span>{group.title}</span>
                    {group.rows.map((s) => (
                      <div
                        key={s.id}
                        className={`session-row ${session?.id === s.id ? 'current' : ''}`}
                        role="button"
                        tabIndex={0}
                        onClick={() => openSession(s)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') openSession(s);
                        }}
                      >
                        <span className="session-glyph">
                          <MessageSquareText size={15} />
                        </span>
                        <span className="session-copy">
                          <strong>{s.title}</strong>
                          <small>
                            {s.entityMode === 'ENTERPRISE' ? '企业' : '个人'} ·{' '}
                            {modes.find(([m]) => m === s.platformMode)?.[1] || '创作'}
                          </small>
                        </span>
                        <button
                          className="session-delete"
                          aria-label="重命名会话"
                          onClick={(e) => {
                            e.stopPropagation();
                            void renameSession(s);
                          }}
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          className="session-delete"
                          aria-label="删除会话"
                          onClick={(e) => {
                            e.stopPropagation();
                            void removeSession(s);
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                  </section>
                ))}
              </div>
              <div className="sidebar-footer">
                <LockKeyhole size={13} />
                数据保存在此设备
              </div>
            </aside>

            <section className="center-panel">
              <div className="studio-heading">
                <div>
                  <span className="eyebrow">
                    文案创作 / {entity === 'PERSONAL' ? '个人 IP' : '企业官号'}
                  </span>
                  <h1>
                    {entity === 'PERSONAL'
                      ? '把工作经验，写成自己的表达。'
                      : '从已审核的公开资料开始。'}
                  </h1>
                </div>
                <span className="local-tag">
                  <span className="status-dot" />
                  本地工作区
                </span>
              </div>
              <div className="platform-tabs" role="tablist">
                {modes.map(([value, label]) => (
                  <button
                    key={value}
                    className={platform === value ? 'active' : ''}
                    role="tab"
                    aria-selected={platform === value}
                    onClick={() => setPlatform(value)}
                  >
                    {label}
                  </button>
                ))}
                <button
                  className="clear-context"
                  onClick={() => {
                    origin.current = {};
                    setInput('');
                    void createSession({
                      entityMode: entity,
                      platformMode: platform,
                      kbId: activeKb?.id,
                      purpose,
                      skill,
                    });
                  }}
                >
                  清空上下文
                </button>
              </div>
              <div className="chat-flow" aria-live="polite">
                {visibleMessages.length === 0 && (
                  <div className="welcome-card">
                    <div className="welcome-icon">
                      <Sparkles size={17} />
                    </div>
                    <div>
                      <strong>先提供本次要处理的素材</strong>
                      <p>
                        你可以描述一个工作切片、观点或案例。每次发送前都需要检查并确认内容适合交给当前模型服务。
                      </p>
                    </div>
                    <div className="welcome-rule">
                      <span>01</span>核对素材与附件 <span>02</span>确认接收方 <span>03</span>
                      检查生成内容
                    </div>
                  </div>
                )}
                {visibleMessages.map((m) => (
                  <div key={m.id} className={`message ${m.role}`}>
                    <div className="message-label">
                      {m.role === 'user' ? '你的素材' : '生成结果'}
                      <time>
                        {new Date(m.createdAt).toLocaleTimeString('zh-CN', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </time>
                    </div>
                    <div className="message-body">
                      {(m.content &&
                        (m.role === 'assistant' ? <MarkdownText text={m.content} /> : m.content)) ||
                        (busy && m.role === 'assistant' ? (
                          <span className="typing">
                            正在生成<span>···</span>
                          </span>
                        ) : (
                          ''
                        ))}
                    </div>
                    {m.role === 'assistant' && m.cards?.length ? (
                      <div className="message-card-count">
                        {m.cards.length} 个结构化成稿卡片已整理到右侧
                      </div>
                    ) : null}
                  </div>
                ))}
                {inspirations.filter((x) => (x.entityMode ?? 'PERSONAL') === entity && !x.isConverted)
                  .length > 0 &&
                  visibleMessages.length === 0 && (
                    <div className="inspiration-strip">
                      <div>
                        <Lightbulb size={15} />
                        <strong>待整理灵感</strong>
                      </div>
                      {inspirations
                        .filter((x) => (x.entityMode ?? 'PERSONAL') === entity && !x.isConverted)
                        .slice(0, 2)
                        .map((item) => (
                          <button key={item.id} onClick={() => void useInspiration(item)}>
                            {item.text}
                            <ArrowLeft size={13} />
                          </button>
                        ))}
                    </div>
                  )}
              </div>
              <form className="composer" onSubmit={onSubmit}>
                <StrategyPicker
                  ctx={ctx}
                  value={strategyIds}
                  onChange={(ids) => {
                    setStrategies(ids);
                    setReviewed(false);
                  }}
                />
                {attachments.length > 0 && (
                  <div className="attachment-list">
                    {attachments.map((d, i) => (
                      <span key={`${d.name}-${i}`}>
                        <FileText size={13} />
                        {d.name}
                        <button
                          type="button"
                          onClick={() => {
                            invalidateQuickRefine();
                            setAttachments((all) => all.filter((_, index) => index !== i));
                            setReviewed(false);
                          }}
                          aria-label={`移除 ${d.name}`}
                        >
                          <X size={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <textarea
                  value={input}
                  onChange={(e) => {
                    setInput(e.target.value);
                    setReviewed(false);
                  }}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void sendMessage();
                    }
                  }}
                  placeholder={
                    entity === 'ENTERPRISE'
                      ? '输入可公开的业务素材…'
                      : '输入素材或想法…'
                  }
                  aria-label="创作素材"
                />
                <div className="composer-toolbar">
                  <div className="composer-tools">
                    <button
                      type="button"
                      className="text-action"
                      onClick={() => inputFileRef.current?.click()}
                    >
                      <Upload size={14} />
                      添加附件
                    </button>
                    <input
                      ref={inputFileRef}
                      className="sr-only"
                      type="file"
                      multiple
                      accept=".md,.txt,.docx"
                      onChange={addAttachment}
                    />
                    <span className="input-count">{input.length} 字</span>
                  </div>
                  <button
                    title={isMac ? '⌘ + Enter' : 'Ctrl + Enter'}
                    type="submit"
                    className="primary-button"
                    disabled={busy || !input.trim()}
                  >
                    {busy ? '生成中…' : '生成文案'}
                    <Send size={15} />
                  </button>
                </div>
              </form>
            </section>

            <aside className="output-panel">
              {outputCollapsed ? (
                <button
                  className="outline-button expand-output"
                  aria-label="展开成稿"
                  onClick={() => setOutputCollapsed(false)}
                >
                  <FileText size={17} />
                </button>
              ) : (
                <>
                  <div className="output-head">
                    <div>
                      <span className="eyebrow">成稿预览</span>
                      <h2>成稿与精修</h2>
                    </div>
                    <button
                      className="small-icon"
                      aria-label="收起成稿"
                      title="收起成稿"
                      onClick={() => setOutputCollapsed(true)}
                    >
                      <ChevronDown size={17} />
                    </button>
                  </div>
                  {latestCards.length ? (
                    <>
                      <div className="output-cards">
                        {latestCards.map((card) => (
                          <OutputCardView
                            key={card.id}
                            card={card}
                            onCopy={() =>
                              card.cardType === 'VIDEO_CLEAN_VOICEOVER'
                                ? copyVoiceover(card.content)
                                : void copy(card.content)
                            }
                            copyText={(text) => void copy(text)}
                            onSave={() => void saveAsset(card)}
                          />
                        ))}
                      </div>
                      <div className="refine-area">
                        <span className="section-label">继续调整当前成稿</span>
                        <div className="refine-chips">
                          {Object.keys(QUICK_REFINE_PROMPTS).map((label) => (
                            <button
                              key={label}
                              disabled={busy}
                              onClick={() => void sendMessage(
                                QUICK_REFINE_PROMPTS[label],
                                quickRefineActions[label as keyof typeof quickRefineActions] ?? true,
                              )}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                        <button
                          className="outline-button preference-button"
                          onClick={() => void savePreference()}
                        >
                          <Lightbulb size={15} />
                          记为长期偏好
                        </button>
                        <button className="outline-button" onClick={() => void saveCards(latestCards)}>
                          <Archive size={15} />
                          存入文稿资产库
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="empty-output">
                      <div className="empty-output-mark">
                        <FileText size={19} />
                      </div>
                      <strong>生成后在这里检查成稿</strong>
                      <p>确认事实、口吻和公开范围，再复制或归档到文稿资产库。</p>
                      <div className="output-note">
                        <ShieldCheck size={14} />
                        企业模式只使用已审核的 L1 资料
                      </div>
                    </div>
                  )}
                </>
              )}
            </aside>
          </main>
        )}

        {view === 'library' && (
          <LibraryView
            drafts={filteredDrafts}
            filter={draftFilter}
            setFilter={setDraftFilter}
            entityFilter={draftEntityFilter}
            setEntityFilter={setDraftEntityFilter}
            statusFilter={draftStatusFilter}
            setStatusFilter={setDraftStatusFilter}
            search={search}
            setSearch={setSearch}
            selected={selectedDraft}
            setSelected={setSelectedDraft}
            copy={copy}
            exportText={exportText}
            setDrafts={setDrafts}
            readOnly={existingOnly}
          />
        )}
        {view === 'skills' && !existingOnly && (
          <SkillsView
            authorized={authorized}
            skills={skill}
            setSkill={setSkill}
            input={skillInput}
            setInput={setSkillInput}
            output={skillOutput}
            busy={busy}
            run={runSkill}
            reviewed={reviewed}
            setReviewed={setReviewed}
            recipient={skillRecipient}
            setRecipient={setSkillRecipient}
            endpoint={settings.apiBaseUrl}
            stance={contractStance}
            setStance={setContractStance}
            activeKb={activeKb}
          />
        )}
      </div>
      {settingsOpen && (
        <SettingsDialog
          ctx={ctx}
          switchLayout={existingOnly ? undefined : switchLayout}
          close={() => {
            setSettingsOpen(false);
            setApiKeyDraft('');
          }}
          onRenew={() => {
            setRenewing(true);
            setExistingOnly(false);
            setSettingsOpen(false);
          }}
          settings={settings}
          modelSettings={modelSettings}
          onModelSaved={applySettingsSave}
          onConnectionVerified={clearModelPending}
          apiKeyDraft={apiKeyDraft}
          setApiKeyDraft={setApiKeyDraft}
          license={license}
          deviceCode={deviceCode}
          copy={copy}
          exportAll={() => void exportAllLocal()}
        />
      )}
      {taskId && (
        <button className="cw-cancel" onClick={() => void desktopApi()?.cancelGeneration(taskId)}>
          处理中 · 取消请求
        </button>
      )}
      {enterpriseOpen && <EnterpriseEditionDialog close={() => setEnterpriseOpen(false)} />}
      {authorized &&
        gatewayReady &&
        !existingOnly &&
        !settingsOpen &&
        enabled &&
        !enterpriseOpen &&
        (keyDialog || (!demoMode && (!modelSettings?.hasKey || modelCheckPending))) && (
          <KeyOnboarding
            settings={settings}
            replacement={keyDialog && Boolean(modelSettings?.hasKey) && !modelCheckPending}
            savedKey={Boolean(modelSettings?.hasKey)}
            onSave={saveGatewayKey}
            onTest={testGatewayKey}
            onComplete={finishGatewaySetup}
            onRegister={() => openGatewayPage('register')}
            onDemo={() => {
              setDemoMode(true);
              setKeyDialog(false);
            }}
            close={
              keyDialog && (demoMode || (modelSettings?.hasKey && !modelCheckPending))
                ? () => setKeyDialog(false)
                : undefined
            }
          />
        )}
      {kbPreview && (
        <KbReviewDialog
          preview={kbPreview}
          fullTextConfirmed={kbFullTextConfirmed}
          onConfirmFullText={setKbFullTextConfirmed}
          text={kbEditable}
          setText={(next) => {
            setKbEditable(next);
            setKbDirty(true);
            setKbFullTextConfirmed(false);
          }}
          dirty={kbDirty}
          saving={kbSaving}
          onReparse={reparseKb}
          onSave={saveKb}
          onCancel={() => setKbPreview(null)}
        />
      )}
      {toast && (
        <div className="toast-message" role="status">
          <CheckCircle2 size={16} />
          {toast}
        </div>
      )}
    </div>
  );

  async function handleDroppedFile(file: File) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await importKb(
        api()
          ? await api()!.readDocument({ name: file.name, bytes })
          : { name: file.name, text: await file.text() },
      );
    } catch (err) {
      setToast((err as Error).message || '读取文件失败');
    }
  }
  async function removeSession(s: ChatSession) {
    if (!confirm(`删除会话“${s.title}”？`)) return;
    await api()?.removeSession(s.id);
    await db.messages.where('sessionId').equals(s.id).delete();
    await db.sessions.delete(s.id);
    const rest = await db.sessions
      .where('workspaceId')
      .equals(workspaceId)
      .reverse()
      .sortBy('updatedAt');
    setSessions(rest);
    if (session?.id === s.id) setSession(null);
  }
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
      <circle cx="10.8" cy="10.8" r="6.7" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <path d="m16 16 4 4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

function ActivationPage(props: {
  deviceCode: string;
  code: string;
  setCode: (v: string) => void;
  error: string;
  busy: boolean;
  onSubmit: (e: FormEvent) => void;
  onCopy: () => void;
  onSettings: () => void;
  onExisting: () => void;
  exportAll: () => void;
  copy: (s: string) => void;
  settingsOpen: boolean;
  closeSettings: () => void;
  settings: LocalSettings;
  modelSettings: ModelSettings | null;
  onModelSaved: (settings: ModelSettings) => void;
  apiKeyDraft: string;
  setApiKeyDraft: (v: string) => void;
}) {
  return (
    <div className="activation-screen">
      <div className="activation-side">
        <div className="brand-lockup">
          <div className="brand-mark">
            <MessageSquareText size={18} />
          </div>
          <div>
            <strong>文案工作台</strong>
            <span>{desktopName} 本地版</span>
          </div>
        </div>
        <div className="activation-copy">
          <span className="eyebrow">本地工作区</span>
          <h1>
            你的工作经验，
            <br />
            留在自己的工作区。
          </h1>
          <p>激活后即可使用本地知识库、文稿资产和创作工作流。模型服务需另行配置。</p>
          <div className="activation-points">
            <span>
              <ShieldCheck size={16} />
              离线激活验证
            </span>
            <span>
              <LockKeyhole size={16} />
              资料保存在本机
            </span>
            <span>
              <Archive size={16} />
              到期仍可导出已有资料
            </span>
          </div>
        </div>
        <span className="activation-build">{desktopName} 桌面端</span>
      </div>
      <div className="activation-main">
        <div className="activation-card">
          <div className="activation-icon">
            <KeyRound size={20} />
          </div>
          <span className="eyebrow">软件授权</span>
          <h2>激活你的工作台</h2>
          <SetupSteps activated={false} />
          <p>将设备码提供给管理员获取激活码。授权和模型 API Key 独立管理。</p>
          <label className="field-label">本机设备码</label>
          <div className="device-code-field">
            <code>{props.deviceCode || '读取设备码中…'}</code>
            <button onClick={props.onCopy}>
              <Clipboard size={14} />
              复制
            </button>
          </div>
          <form onSubmit={props.onSubmit}>
            <label className="field-label" htmlFor="activation-code">
              激活码
            </label>
            <textarea
              id="activation-code"
              value={props.code}
              onChange={(e) => props.setCode(e.target.value)}
              placeholder="粘贴管理员提供的 CW1 激活码"
              rows={3}
            />
            <button
              className="primary-button activation-submit"
              disabled={!props.code.trim() || props.busy}
            >
              {props.busy ? '正在验证…' : '立即激活'}
              <ArrowDownToLine size={16} />
            </button>
          </form>
          {props.error && (
            <div className="activation-error" role="alert">
              {props.error}
            </div>
          )}
          <div className="activation-help">没有激活码？请联系软件管理员，并提供上方设备码。</div>
          <button className="settings-inline" onClick={props.onSettings}>
            <Settings2 size={15} />
            先配置模型服务
          </button>
          <button className="settings-inline" onClick={props.onExisting}>
            <Archive size={15} />
            查阅或导出已有本地资料
          </button>
        </div>
        <footer>授权仅用于启用客户端功能，不包含模型服务额度。</footer>
      </div>
      {props.settingsOpen && (
        <SettingsDialog
          close={props.closeSettings}
          settings={props.settings}
          modelSettings={props.modelSettings}
          onModelSaved={props.onModelSaved}
          apiKeyDraft={props.apiKeyDraft}
          setApiKeyDraft={props.setApiKeyDraft}
          exportAll={props.exportAll}
          copy={props.copy}
          deviceCode={props.deviceCode}
        />
      )}
    </div>
  );
}

function KbReviewDialog({
  preview,
  fullTextConfirmed,
  onConfirmFullText,
  text,
  setText,
  dirty,
  saving,
  onReparse,
  onSave,
  onCancel,
}: {
  preview: {
    document: LocalDocument;
    record: KnowledgeBaseRecord;
    mode: EntityMode;
  };
  fullTextConfirmed: boolean;
  onConfirmFullText: (checked: boolean) => void;
  text: string;
  setText: (v: string) => void;
  dirty: boolean;
  saving: boolean;
  onReparse: () => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const invalid = !preview.record.l1PublicContent;
  const requiresFullText = preview.record.requiresFullTextConfirmation === true;
  return (
    <div className="modal-backdrop">
      <section
        className="modal kb-review-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kb-review-title"
      >
        <div className="modal-head">
          <div>
            <span className="eyebrow">知识库导入</span>
            <h2 id="kb-review-title">检查知识库分区</h2>
          </div>
          <button className="icon-button" onClick={onCancel} disabled={saving} aria-label="关闭">
            <X size={18} />
          </button>
        </div>
        <div className="review-alert">
          <ShieldCheck size={17} />
          <p>{requiresFullText
            ? '未检测到 L2 隔离分区，请确认以下全文均为可对外公开的 L1 内容。'
            : '请核对主体和下方 L1 预览。导入确认前，文档不会挂载到会话。'}</p>
        </div>
        <div className={`partition-summary ${invalid ? 'partition-invalid' : ''}`}>
          <strong>
            {invalid
              ? '未识别到可用 L1 内容'
              : preview.mode === 'ENTERPRISE' ? '企业官号 · L1 预览' : '个人 IP · L1 预览'}
          </strong>
          <span>
            {invalid
              ? '保存不会解锁对外发送。请按下方规则补充明确分区。'
              : `文档 ${preview.document.name} · 识别并屏蔽 ${preview.record.blockedCharCount.toLocaleString()} 字符`}
          </span>
        </div>
        <div className="reviewed-slice">
          <strong>{requiresFullText ? '待确认的全文' : '本次审核的 L1 公开内容'}</strong>
          <pre>{preview.record.l1PublicContent || '未识别到明确的 L1 区。请修订文档并重新解析。'}</pre>
        </div>
        {requiresFullText && (
          <label className="review-check">
            <input
              type="checkbox"
              disabled={dirty || invalid || saving}
              checked={fullTextConfirmed}
              onChange={(event) => onConfirmFullText(event.target.checked)}
            />
            <span>我已核对上方全文预览，确认这些内容均可公开。</span>
          </label>
        )}
        <details className="kb-source-editor">
          <summary>查看或修订原文（可能含隔离内容）</summary>
          <textarea
            id="kb-content"
            aria-label="文档原文"
            className="kb-content-editor"
            value={text}
            disabled={saving}
            onChange={(e) => setText(e.target.value)}
            spellCheck={false}
          />
        </details>
        <div className="modal-actions">
          <button className="outline-button" onClick={onCancel} disabled={saving}>
            取消
          </button>
          {dirty && (
            <button className="outline-button" onClick={onReparse}>
              重新解析分区
            </button>
          )}
          <button className="primary-button" disabled={saving || dirty || invalid || (requiresFullText && !fullTextConfirmed)} onClick={onSave}>
            <Check size={15} />
            {saving ? '正在保存…' : '确认并保存'}
          </button>
        </div>
      </section>
    </div>
  );
}

function OutputCardView({
  card,
  onCopy,
  copyText,
  onSave,
}: {
  card: OutputCard;
  onCopy: () => void;
  copyText: (text: string) => void;
  onSave: () => void;
}) {
  return (
    <article className="output-card">
      <div className="output-card-head">
        <div>
          <span className={`platform-mark ${card.platform.toLowerCase()}`}>
            {card.platform === 'MOMENTS'
              ? '朋'
              : card.platform === 'ARTICLE'
                ? '文'
                : card.platform === 'VIDEO'
                  ? '视'
                  : '稿'}
          </span>
          <div>
            <strong>{card.title}</strong>
            <small>
              {card.charCount.toLocaleString()} 字
              {card.estimatedSeconds ? ` · 约 ${card.estimatedSeconds} 秒` : ''}
            </small>
          </div>
        </div>
        {card.cardType === 'VIDEO_CLEAN_VOICEOVER' ? (
          <button className="outline-button voiceover-copy" onClick={onCopy}>
            <Clipboard size={15} />
            一键复制纯口播稿
          </button>
        ) : (
          <button className="small-icon" onClick={onCopy} title="复制成稿" aria-label="复制成稿">
            <Clipboard size={15} />
          </button>
        )}
      </div>
      <div className="output-card-body">
        {card.cardType === 'ARTICLE_TITLES' ? (
          <ul className="article-titles">
            {card.content
              .split('\n')
              .map((line) => line.replace(/^\s*(?:[-*]\s+|\d+[.、]\s*)/, '').trim())
              .filter(Boolean)
              .map((title, index) => (
                <li key={index}>
                  <button onClick={() => copyText(title)} title="复制此标题">
                    {title}
                  </button>
                </li>
              ))}
          </ul>
        ) : card.cardType === 'VIDEO_CLEAN_VOICEOVER' ? (
          card.content
        ) : (
          <MarkdownText text={card.content} />
        )}
      </div>
      <button className="save-card-link" onClick={onSave}>
        <Archive size={13} />
        存入文稿资产库
      </button>
    </article>
  );
}

function LibraryView({
  drafts,
  filter,
  setFilter,
  entityFilter,
  setEntityFilter,
  statusFilter,
  setStatusFilter,
  search,
  setSearch,
  selected,
  setSelected,
  copy,
  exportText,
  setDrafts,
  readOnly: locked,
}: {
  drafts: DraftAsset[];
  filter: string;
  setFilter: (v: string) => void;
  entityFilter: string;
  setEntityFilter: (v: string) => void;
  statusFilter: string;
  setStatusFilter: (v: string) => void;
  search: string;
  setSearch: (v: string) => void;
  selected: DraftAsset | null;
  setSelected: (d: DraftAsset | null) => void;
  copy: (s: string) => void;
  exportText: (name: string, text: string, format: 'md' | 'docx' | 'json', row?: DraftAsset) => void;
  setDrafts: (fn: (d: DraftAsset[]) => DraftAsset[]) => void;
  readOnly: boolean;
}) {
  const tabs = [
    ['ALL', '全部'],
    ['MOMENTS', '朋友圈'],
    ['ARTICLE', '公众号'],
    ['VIDEO', '视频号'],
  ];
  const current =
    selected && drafts.find((d) => d.id === selected.id)
      ? drafts.find((d) => d.id === selected.id)!
      : null;
  const readOnly = locked || !!current?.editorialState || !!current?.imported;
  return (
    <main className="library-view">
      <div className="view-title">
        <div>
          <span className="eyebrow">已归档内容</span>
          <h1>文稿资产库</h1>
          <p>与创作会话分开保存。只归档你确认过的成稿。</p>
        </div>
        <span className="library-count">{drafts.length} 份本地文稿</span>
      </div>
      <div className="library-toolbar">
        <div className="library-tabs">
          {tabs.map(([id, label]) => (
            <button key={id} className={filter === id ? 'active' : ''} onClick={() => setFilter(id)}>
              {label}
            </button>
          ))}
        </div>
        <label className="library-search">
          <SearchIcon />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索标题或正文"
          />
        </label>
      </div>
      <div className="library-subfilters">
        <label>
          主体
          <select value={entityFilter} onChange={(e) => setEntityFilter(e.target.value)}>
            <option value="ALL">全部</option>
            <option value="PERSONAL">个人 IP</option>
            <option value="ENTERPRISE">企业官号</option>
          </select>
        </label>
        <label>
          状态
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="ALL">全部</option>
            <option value="STARRED">星标收藏</option>
            <option value="PUBLISHED">已发布</option>
            <option value="DRAFT">待发布</option>
          </select>
        </label>
      </div>
      <div className="library-content">
        <div className="draft-list">
          {drafts.length ? (
            drafts.map((d) => (
              <article
                key={d.id}
                role="button"
                tabIndex={0}
                className={`draft-row ${current?.id === d.id ? 'active' : ''}`}
                onClick={() => setSelected(d)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelected(d);
                  }
                }}
              >
                <span className={`platform-mark ${d.platform.toLowerCase()}`}>
                  {d.platform === 'MOMENTS'
                    ? '朋'
                    : d.platform === 'ARTICLE'
                      ? '文'
                      : d.platform === 'VIDEO'
                        ? '视'
                        : '稿'}
                </span>
                <div>
                  <strong>{d.title}</strong>
                  <p>{d.content.slice(0, 92).replace(/\s/g, ' ')}</p>
                  <small>
                    {new Date(d.updatedAt).toLocaleDateString('zh-CN')} ·{' '}
                    {d.entityType === 'ENTERPRISE' ? '企业官号' : '个人 IP'} · {d.charCount} 字
                  </small>
                </div>
                {!locked && !d.imported && !d.editorialState && (
                  <button
                    className="star-button"
                    aria-label="星标"
                    onClick={(e) => {
                      e.stopPropagation();
                      const next = {
                        ...d,
                        isStarred: !d.isStarred,
                        updatedAt: Date.now(),
                      };
                      void db.draftAssets.put(next);
                      setDrafts((all) => all.map((x) => (x.id === d.id ? next : x)));
                    }}
                  >
                    <Star size={15} fill={d.isStarred ? 'currentColor' : 'none'} />
                  </button>
                )}
              </article>
            ))
          ) : (
            <div className="library-empty">
              <div>
                <Archive size={19} />
              </div>
              <strong>没有符合条件的文稿</strong>
              <p>调整筛选条件，或在文案台归档一份已检查的成稿。</p>
            </div>
          )}
        </div>
        <section className="draft-preview">
          {current ? (
            <>
              <div className="preview-meta">
                <span>
                  {current.entityType === 'ENTERPRISE' ? '企业官号' : '个人 IP'} · {current.platform}
                </span>
                {!readOnly && (
                  <button
                    className="small-icon"
                    onClick={() => {
                      const next = {
                        ...current,
                        isStarred: !current.isStarred,
                      };
                      void db.draftAssets.put(next);
                      setDrafts((all) => all.map((x) => (x.id === next.id ? next : x)));
                    }}
                  >
                    <Star size={16} fill={current.isStarred ? 'currentColor' : 'none'} />
                  </button>
                )}
              </div>
              <input
                className="draft-title-input"
                value={current.title}
                disabled={readOnly}
                onChange={(e) => {
                  const next = {
                    ...current,
                    title: e.target.value,
                    updatedAt: Date.now(),
                  };
                  setSelected(next);
                  setDrafts((all) => all.map((x) => (x.id === next.id ? next : x)));
                  void db.draftAssets.put(next);
                }}
              />
              <textarea
                className="draft-editor"
                value={current.content}
                readOnly={readOnly}
                onChange={(e) => {
                  const next = {
                    ...current,
                    content: e.target.value,
                    charCount: e.target.value.replace(/\s/g, '').length,
                    updatedAt: Date.now(),
                  };
                  setSelected(next);
                  setDrafts((all) => all.map((x) => (x.id === next.id ? next : x)));
                  void db.draftAssets.put(next);
                }}
              />
              <div className="draft-preview-footer">
                <label className="publish-toggle">
                  <input
                    type="checkbox"
                    disabled={readOnly}
                    checked={current.status === 'PUBLISHED'}
                    onChange={(e) => {
                      const next = {
                        ...current,
                        status: (e.target.checked ? 'PUBLISHED' : 'DRAFT') as DraftStatus,
                      };
                      setSelected(next);
                      setDrafts((all) => all.map((x) => (x.id === next.id ? next : x)));
                      void db.draftAssets.put(next);
                    }}
                  />
                  {current.status === 'PUBLISHED' ? '已发布' : '待发布'}
                </label>
                <span>{current.charCount} 字</span>
              </div>
              <div className="draft-actions">
                <button className="outline-button" onClick={() => copy(current.content)}>
                  <Clipboard size={14} />
                  复制
                </button>
                <button
                  className="outline-button"
                  onClick={() => exportText(current.title || '文稿', current.content, 'md', current)}
                >
                  <ArrowDownToLine size={14} />
                  导出 Markdown
                </button>
                <button
                  className="outline-button"
                  onClick={() => exportText(current.title || '文稿', current.content, 'docx', current)}
                >
                  <FileText size={14} />
                  {desktopApi() ? '导出 DOCX' : '导出 Word (.doc)'}
                </button>
                {!readOnly && (
                  <button
                    className="danger-quiet"
                    onClick={async () => {
                      if (confirm('删除这份文稿资产？')) {
                        await removeDraft(current);
                        setDrafts((all) => all.filter((x) => x.id !== current.id));
                        setSelected(null);
                      }
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="preview-placeholder">
              <FileText size={21} />
              <strong>选择一份文稿</strong>
              <span>在左侧浏览和编辑已归档的内容</span>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

function SkillsView({
  authorized,
  skills,
  setSkill,
  input,
  setInput,
  output,
  busy,
  run,
  reviewed,
  setReviewed,
  recipient,
  setRecipient,
  endpoint,
  stance,
  setStance,
  activeKb,
}: {
  authorized: boolean;
  skills?: EnterpriseSkillId;
  setSkill: (v: EnterpriseSkillId) => void;
  input: string;
  setInput: (v: string) => void;
  output: string;
  busy: boolean;
  run: () => void;
  reviewed: boolean;
  setReviewed: (v: boolean) => void;
  recipient: string;
  setRecipient: (v: string) => void;
  endpoint: string;
  stance: '甲方' | '乙方';
  setStance: (v: '甲方' | '乙方') => void;
  activeKb: KnowledgeBaseRecord | null;
}) {
  const catalog: Array<{
    id: EnterpriseSkillId;
    title: string;
    tag: string;
    summary: string;
  }> = [
    {
      id: 'MEETING_ACTION',
      title: '决策待办拆解官',
      tag: '会议与沟通',
      summary: '整理会议纪要和沟通记录，提炼决策摘要、未决分歧、待办清单与群确认通知。',
    },
    {
      id: 'CONTRACT_AUDIT',
      title: '商业避坑初审官',
      tag: '合同与标书',
      summary: '对照企业内部风控资料，梳理条款风险等级、修改方向和谈判话术。',
    },
    {
      id: 'PROPOSAL_ADVISOR',
      title: '客户背调与提案参谋',
      tag: '客户与提案',
      summary: '结合客户背景和已脱敏案例，准备破冰话术、试点提案与异议应答。',
    },
  ];
  const chosen = catalog.find((x) => x.id === skills) || catalog[0];
  return (
    <main className="skills-view">
      <div className="view-title">
        <div>
          <span className="eyebrow">企业办公助手</span>
          <h1>企业高效助手</h1>
          <p>处理企业内部资料前，先确认模型服务接收方和输入范围。</p>
        </div>
        <span className="internal-tag">
          <LockKeyhole size={14} />
          内部用途
        </span>
      </div>
      <div className="skills-layout">
        <aside className="skill-picker">
          {catalog.map((item, i) => (
            <button
              key={item.id}
              className={`skill-option ${chosen.id === item.id ? 'active' : ''}`}
              onClick={() => setSkill(item.id)}
            >
              <span className="skill-index">0{i + 1}</span>
              <div>
                <small>{item.tag}</small>
                <strong>{item.title}</strong>
                <p>{item.summary}</p>
              </div>
            </button>
          ))}
        </aside>
        <section className="skill-workspace">
          <div className="skill-workspace-head">
            <div>
              <span className="eyebrow">{chosen.tag}</span>
              <h2>{chosen.title}</h2>
              <p>{chosen.summary}</p>
            </div>
            {chosen.id !== 'MEETING_ACTION' && (
              <div className="l2-indicator">
                <ShieldCheck size={14} />
                仅本次内部分析可读取企业 L2
              </div>
            )}
          </div>
          {chosen.id !== 'MEETING_ACTION' && (
            <div className="recipient-confirm">
              <div>
                <LockKeyhole size={16} />
                <div>
                  <strong>确认模型服务接收方</strong>
                  <span>内部资料会发送至你配置的模型服务，请核对数据处理与保留规则。</span>
                </div>
              </div>
              <input
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                placeholder="输入与设置中完全一致的 Base URL"
              />
            </div>
          )}
          {chosen.id === 'CONTRACT_AUDIT' && (
            <label className="stance-select">
              审查立场
              <select value={stance} onChange={(e) => setStance(e.target.value as '甲方' | '乙方')}>
                <option>乙方</option>
                <option>甲方</option>
              </select>
            </label>
          )}
          <label className="field-label" htmlFor="skill-input">
            待分析内容
          </label>
          <textarea
            id="skill-input"
            className="skill-input"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setReviewed(false);
            }}
            placeholder={
              chosen.id === 'MEETING_ACTION'
                ? '粘贴会议纪要、转写或沟通记录…'
                : chosen.id === 'CONTRACT_AUDIT'
                  ? '粘贴合同条款或标书片段…'
                  : '输入目标客户的公开背景与沟通记录…'
            }
          />
          <label className="review-check skill-review">
            <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} />
            <span>我已确认输入内容可发送用于企业内部分析，并已移除无关敏感信息。</span>
          </label>
          <div className="skill-submit-row">
            <span>
              {activeKb?.entityType === 'ENTERPRISE' ? '已挂载企业知识库' : '尚未挂载企业知识库'}
              {chosen.id !== 'MEETING_ACTION' &&
                (!activeKb?.l2InternalContent ? ' · L2 缺失' : ' · L2 可用')}
            </span>
            <button className="primary-button" disabled={busy || !input.trim()} onClick={run}>
              {busy ? '正在分析…' : '开始分析'}
              <Send size={15} />
            </button>
          </div>
          {output && (
            <div className="skill-result">
              <div className="section-row">
                <strong>分析结果</strong>
                <span>仅保存于当前会话</span>
              </div>
              {chosen.id === 'CONTRACT_AUDIT' ? <RiskMarkdown text={output} /> : <pre>{output}</pre>}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

function SettingsDialog({
  ctx,
  switchLayout,
  close,
  onRenew,
  settings: savedSettings,
  modelSettings,
  onModelSaved,
  onConnectionVerified,
  apiKeyDraft,
  setApiKeyDraft,
  license,
  deviceCode,
  copy,
  exportAll,
}: {
  ctx?: CreativeContext;
  switchLayout?: () => void;
  close: () => void;
  onRenew?: () => void;
  settings: LocalSettings;
  modelSettings: ModelSettings | null;
  onModelSaved: (settings: ModelSettings) => void;
  onConnectionVerified?: () => void;
  apiKeyDraft: string;
  setApiKeyDraft: (v: string) => void;
  license?: LicenseStatus | null;
  deviceCode?: string;
  copy?: (s: string) => void;
  exportAll?: () => void;
}) {
  const [testing, setTesting] = useState(false);
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const [settings, setDraftSettings] = useState(savedSettings);
  const desktop = desktopApi();
  const clearCache = async () => {
    try {
      await desktop?.clearCache();
      setStatus('临时缓存已清理');
    } catch (error) {
      setStatus((error as Error).message);
    }
  };
  const update = (patch: Partial<LocalSettings>) =>
    setDraftSettings((current) => ({ ...current, ...patch }));
  const save = async () => {
    const runtime = api();
    if (!runtime) {
      setStatus('网关设置尚未就绪，请稍后重试。');
      return;
    }
    setSaving(true);
    setStatus('');
    try {
      const result = await runtime.saveSettings({
        ...settings,
        ...(apiKeyDraft.trim() ? { apiKey: apiKeyDraft.trim() } : {}),
      });
      update({
        apiBaseUrl: result.apiBaseUrl,
        modelName: result.modelName,
        globalShortcut: result.globalShortcut,
        minimizeToTray: result.minimizeToTray,
        launchAtLogin: result.launchAtLogin,
      });
      onModelSaved(result);
      setApiKeyDraft('');
      setStatus('设置已保存。');
    } catch (e) {
      setStatus((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const test = async () => {
    const runtime = api();
    if (!runtime) {
      setStatus('模型服务尚未就绪，请稍后重试。');
      return;
    }
    if (
      apiKeyDraft ||
      settings.apiBaseUrl !== savedSettings.apiBaseUrl ||
      settings.modelName !== savedSettings.modelName
    ) {
      setStatus('请先保存设置，再测试连接。');
      return;
    }
    setTesting(true);
    setStatus('');
    try {
      setStatus(await runtime.testConnection());
      onConnectionVerified?.();
    } catch (e) {
      setStatus((e as Error).message || '连接失败');
    } finally {
      setTesting(false);
    }
  };
  return (
    <div className="modal-backdrop">
      <section
        className="modal settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
      >
        <div className="modal-head">
          <div>
            <span className="eyebrow">设置偏好</span>
            <h2 id="settings-title">系统设置</h2>
          </div>
          <button className="icon-button" onClick={close} aria-label="关闭">
            <X size={18} />
          </button>
        </div>
        <div className="settings-scroll">
          {switchLayout && ctx && (
            <section className="settings-section row cw-between">
              <strong>工作台布局 · {ctx.classroom ? '课堂版' : '完整版'}</strong>
              <button type="button" className="secondary" disabled={ctx.busy} onClick={switchLayout}>
                {ctx.classroom ? '切换到完整版' : '切换到课堂版'}
              </button>
            </section>
          )}
          {desktop && (
            <section className="settings-section">
              <div className="settings-section-title">
                <span className="settings-icon">
                  <Settings2 size={16} />
                </span>
                <div>
                  <strong>模型服务</strong>
                  <small>模型 API 与软件授权相互独立</small>
                </div>
              </div>
              <label className="field-label">Base URL</label>
              <input
                value={settings.apiBaseUrl}
                onChange={(e) => update({ apiBaseUrl: e.target.value })}
                placeholder="https://api.example.com/v1"
              />
              <label className="field-label">模型名称</label>
              <input
                value={settings.modelName}
                onChange={(e) => update({ modelName: e.target.value })}
                placeholder="模型服务提供的名称"
              />
              <label className="field-label">
                API Key <span>不显示已保存的密钥</span>
              </label>
              <input
                type="password"
                autoComplete="new-password"
                value={apiKeyDraft}
                onChange={(e) => setApiKeyDraft(e.target.value)}
                placeholder={
                  modelSettings?.hasKey ? '已安全保存；输入新值可替换' : '输入模型服务 API Key'
                }
              />
              {status && <p className="settings-status">{status}</p>}
              <div className="settings-actions">
                <button className="outline-button" disabled={testing} onClick={() => void test()}>
                  {testing ? '测试中…' : '测试连接'}
                </button>
                <button className="primary-button" disabled={saving} onClick={() => void save()}>
                  {saving ? '保存中…' : '保存设置'}
                </button>
              </div>
            </section>
          )}
          {desktop && ctx && <SearchSettings ctx={ctx} />}
          {desktop && (
            <section className="settings-section">
              <div className="settings-section-title">
                <span className="settings-icon">
                  <KeyRound size={16} />
                </span>
                <div>
                  <strong>软件授权</strong>
                  <small>不包含模型服务额度</small>
                </div>
              </div>
              <div className="license-detail">
                <span className="status-dot" />
                {license?.ok ? `已激活 · 授权 ID ${license.license.id}` : '未激活'}
                {license?.ok && (
                  <small>
                    {license.license.expiresAt
                      ? `有效期至 ${new Date(license.license.expiresAt).toLocaleDateString('zh-CN')}`
                      : '永久授权'}
                  </small>
                )}
              </div>
              {deviceCode && (
                <div className="device-code-field compact">
                  <code>{deviceCode}</code>
                  <button onClick={() => copy?.(deviceCode)}>
                    <Clipboard size={14} />
                    复制设备码
                  </button>
                </div>
              )}
              <p className="privacy-note">
                授权到期后仍可查阅和导出本地资料。请联系管理员续期或重发授权。
              </p>
              {onRenew && (
                <button className="outline-button backup-button" onClick={onRenew}>
                  <KeyRound size={14} />
                  更新激活码
                </button>
              )}
            </section>
          )}
          <section className="settings-section">
            <div className="settings-section-title">
              <span className="settings-icon">
                <LockKeyhole size={16} />
              </span>
              <div>
                <strong>{desktop ? '桌面与数据' : '本地数据'}</strong>
                <small>本机偏好设置 · {modelSettings?.dataPath || ''}</small>
              </div>
            </div>
            {desktop && (
              <>
                <label className="setting-toggle">
                  <span>
                    <strong>{isMac ? '关闭窗口时保留在菜单栏' : '关闭窗口时最小化到托盘'}</strong>
                    <small>
                      {isMac ? '从菜单栏或程序坞重新打开，按 ⌘Q 退出' : '通过托盘菜单继续使用'}
                    </small>
                  </span>
                  <input
                    type="checkbox"
                    checked={settings.minimizeToTray}
                    onChange={(e) => update({ minimizeToTray: e.target.checked })}
                  />
                </label>
                <label className="setting-toggle">
                  <span>
                    <strong>登录 {desktopName} 时启动</strong>
                    <small>在桌面客户端生效</small>
                  </span>
                  <input
                    type="checkbox"
                    checked={settings.launchAtLogin}
                    onChange={(e) => update({ launchAtLogin: e.target.checked })}
                  />
                </label>
                <label className="field-label">全局快捷键</label>
                <input
                  value={displayShortcut(settings.globalShortcut, isMac)}
                  onChange={(e) => update({ globalShortcut: e.target.value })}
                  placeholder={displayShortcut('Alt+Shift+W', isMac)}
                />
              </>
            )}
            {desktop && (
              <button
                className="outline-button backup-button"
                onClick={() =>
                  void desktopApi()!
                    .backup('project')
                    .catch((e) => alert(e.message))
                }
              >
                导出当前项目备份 JSON
              </button>
            )}
            <button className="outline-button backup-button" onClick={exportAll}>
              <ArrowDownToLine size={14} />
              导出本机数据备份 JSON
            </button>
            {desktop && (
              <button className="outline-button backup-button" onClick={() => void clearCache()}>
                清理临时缓存
              </button>
            )}
          </section>
        </div>
        <div className="modal-actions">
          <button className="outline-button" onClick={close}>
            关闭
          </button>
          <button className="primary-button" onClick={() => void save()}>
            保存设置
          </button>
        </div>
      </section>
    </div>
  );
}

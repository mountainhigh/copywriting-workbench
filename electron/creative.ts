import { clipboard, safeStorage, shell, type BrowserWindow } from 'electron';
import { assertCurrent, currentScope } from '../src/core/project';
import { assemble, publicGuard, reader, type ProjectGrants } from './context';
import { digest, review } from './review';
import { instruction, tasks, validateOutput } from './contract';
import { runSearch, searchUrl, TEST_SEARCH } from './search';
import { safeUrl, type SearchInput } from '../src/core/sources';
import { streamChatCompletion } from '../src/core/llmClient';
import type { TaskRequest } from '../src/types/creative';
import type { EntityMode, KnowledgeBaseRecord, AppSettings } from '../src/types/workbench';

type Host = {
  window(): BrowserWindow;
  license(): Promise<void>;
  approvals(): Record<string, { grants?: ProjectGrants }>;
  settings(): Promise<Pick<AppSettings, 'apiBaseUrl' | 'modelName' | 'apiKey'>>;
  state(): { encryptedSearchKey?: string; encryptedTikHubKey?: string; knowledge: Record<string, KnowledgeBaseRecord> };
  persist(): Promise<void>;
  active: Map<string, AbortController>;
};
const labels = {
  interviewFollowup: '访谈追问',
  interviewOrganize: '整理档案',
  styleBuild: '提炼表达规则',
  topicGenerate: '智能选题',
  contentAnalyze: '内容拆解',
  planGenerate: '一周计划',
};
export function creativeService(host: Host) {
  let verified = false;
  let tikHubVerified = false;
  let searchRevision = 0;
  let preview: { id: string; snapshot: string; expires: number } | undefined;
  let mode: EntityMode = 'PERSONAL';
  const used = new Set<string>();
  return {
    scope(next: EntityMode) {
      if (!['PERSONAL', 'ENTERPRISE'].includes(next)) throw Error('主体无效');
      preview = undefined;
      for (const c of host.active.values()) c.abort();
      mode = next;
    },
    current: () => mode,
    status: () => ({ hasKey: !!host.state().encryptedSearchKey, verified,
      hasTikHubKey: !!host.state().encryptedTikHubKey, tikHubVerified }),
    async saveTikHub(value?: unknown) {
      const scope = currentScope();
      await host.license();
      const key = (typeof value === 'string' ? value : await clipboard.readText()).trim();
      if (!key || key.length > 4096 || /\s/.test(key)) throw Error('请输入有效的 TikHub 密钥');
      if (!(await safeStorage.isAsyncEncryptionAvailable())) throw Error('系统加密暂不可用');
      const encrypted = (await safeStorage.encryptStringAsync(key)).toString('base64');
      assertCurrent(scope);
      const state = host.state(), previous = state.encryptedTikHubKey;
      state.encryptedTikHubKey = encrypted;
      searchRevision++;
      tikHubVerified = false;
      try { await host.persist(); } catch {
        state.encryptedTikHubKey = previous;
        throw Error('密钥未保存');
      }
    },
    async save() {
      const scope = currentScope();
      await host.license();
      const key = (await clipboard.readText()).trim();
      if (!/^[a-zA-Z0-9_.-]{12,512}$/.test(key)) throw Error('请复制有效的 Brave 搜索密钥');
      if (!(await safeStorage.isAsyncEncryptionAvailable())) throw Error('系统加密暂不可用');
      const state = host.state(),
        previous = state.encryptedSearchKey;
      const encrypted = (await safeStorage.encryptStringAsync(key)).toString('base64');
      assertCurrent(scope);
      state.encryptedSearchKey = encrypted;
      searchRevision++;
      verified = false;
      try {
        await host.persist();
      } catch {
        state.encryptedSearchKey = previous;
        throw Error('密钥未保存');
      }
    },
    async open(url: string) {
      const scope = currentScope();
      await host.license();
      const target = safeUrl(url);
      if (!target) throw Error('来源链接不安全');
      await publicGuard(
        reader(host.window().webContents),
        host.state().knowledge,
        decodeURIComponent(target),
      );
      assertCurrent(scope);
      await shell.openExternal(target);
    },
    async task(req: TaskRequest) {
      await host.license();
      if (
        !req ||
        req.mode !== mode ||
        !req.scope ||
        req.scope.entityMode !== mode ||
        Object.keys(req).some(
          (k) => !['scope', 'mode', 'task', 'requestId', 'input', 'kbId', 'kbRevision'].includes(k),
        ) ||
        typeof req.requestId !== 'string' ||
        !/^[\da-f-]{36}$/i.test(req.requestId) ||
        used.has(req.requestId) ||
        host.active.size ||
        !req.input ||
        typeof req.input !== 'object'
      )
        throw Error('重复请求或工作区已变化，请重试');
      const scope = req.scope;
      assertCurrent(scope);
      const { task, requestId, input } = req;
      const modelTask = task === 'planCheck' ? 'planGenerate' : task;
      const keys: Record<string, string[]> = {
        search: ['provider', 'range', 'query', 'refresh'],
        searchTest: ['provider'],
        interviewFollowup: ['interviewId', 'revision'],
        interviewOrganize: ['interviewId', 'revision'],
        styleBuild: ['interviewId', 'revision'],
        topicGenerate: ['platformMode', 'goal', 'sourceIds', 'strategyIds', 'userBrief'],
        planGenerate: [
          'platformMode',
          'goal',
          'startDate',
          'frequency',
          'availableSlots',
          'preference',
          'topicIds',
          'strategyIds',
        ],
        contentAnalyze: ['inputTitle', 'inputText', 'inputUrl', 'userMetrics'],
      };
      if (
        !Object.hasOwn(keys, modelTask) ||
        Array.isArray(input) ||
        Object.keys(input).some(
          (k) => !keys[modelTask].includes(k) && !(k === 'previewId' && task === 'planCheck'),
        )
      )
        throw Error('任务参数无效');
      const controller = new AbortController(),
        signal = controller.signal;
      host.active.set(requestId, controller);
      used.add(requestId);
      const get = reader(host.window().webContents);
      const state = host.state();
      async function check() {
        await host.license();
        if (signal.aborted || mode !== req.mode) throw Error('已取消或工作区已变化');
        assertCurrent(scope);
      }
      try {
        if (task === 'search' || task === 'searchTest') {
          const test = task === 'searchTest';
          const data = (test ? { ...TEST_SEARCH, provider: input.provider, query: input.provider === 'tikhub' ? '' : TEST_SEARCH.query } : input) as SearchInput;
          const url = searchUrl(data);
          await publicGuard(get, state.knowledge, data.query);
          const version = searchRevision;
          const cipher = data.provider === 'tikhub' ? state.encryptedTikHubKey : state.encryptedSearchKey;
          await check();
          if (data.provider === 'brave' && (!cipher || (!test && !verified)))
            throw Error('请先在设置配置并测试 Brave 搜索密钥');
          if (data.provider === 'tikhub' && (!cipher || (!test && !tikHubVerified)))
            throw Error('请先在设置配置并测试 TikHub 密钥');
          await review(
            host.window(),
            test ? '搜索连接测试' : '检索公开资料',
            new URL(url).hostname,
            data.provider === 'tikhub' ? { url, localFilter: data.query } : { query: data.query, range: data.range, url },
            signal,
          );
          await check();
          await publicGuard(get, state.knowledge, data.query);
          if (cipher !== (data.provider === 'tikhub' ? state.encryptedTikHubKey : state.encryptedSearchKey)) throw Error('搜索配置已变化，请重试');
          let key = '';
          if (data.provider === 'brave' || data.provider === 'tikhub') {
            try {
              key = (await safeStorage.decryptStringAsync(Buffer.from(cipher!, 'base64'))).result;
            } catch {
              throw Error('无法解密，请重新保存搜索密钥');
            }
          }
          await check();
          if (version !== searchRevision) throw Error('搜索配置已变化，请重试');
          const result = await runSearch(data, mode, key, signal, url, version);
          if (version !== searchRevision) throw Error('搜索配置已变化，请重试');
          await check();
          if (test && data.provider === 'brave' && cipher === state.encryptedSearchKey)
            verified = result.items.length > 0;
          if (test && data.provider === 'tikhub' && cipher === state.encryptedTikHubKey)
            tikHubVerified = true;
          return result;
        }
        if (!Object.hasOwn(tasks, modelTask)) throw Error('任务类型无效');
        const name = modelTask as keyof typeof tasks;
        const settings = await host.settings();
        const build = () =>
          assemble(
            { ...req, task: modelTask },
            get,
            host.state().knowledge,
            host.approvals()[scope.workspaceId]?.grants,
          );
        const data = await build();
        // Bind approvals and their versions to the local review, not to model input.
        const allowed: string[] = [];
        const excerpts: Record<string, string> = {};
        const parentGrantDigests: Record<string, string> = {};
        const payload =
          'topics' in data
            ? {
                ...data,
                topics: data.topics.map((t) => {
                  if (t.approval) {
                    allowed.push(t.approval.id);
                    excerpts[t.approval.id] = t.title;
                    parentGrantDigests[t.approval.id] = t.approval.digest;
                  }
                  const { approval, ...projection } = t;
                  return projection;
                }),
              }
            : data;
        const snapshot = digest({ scope, settings, name, data });
        const guard = async () => {
          if (allowed.length) await publicGuard(get, host.state().knowledge, JSON.stringify(input));
          await publicGuard(get, host.state().knowledge, JSON.stringify(payload), allowed, excerpts);
          await check();
        };
        await guard();
        if (task === 'planCheck') {
          if (
            !preview ||
            preview.id !== input.previewId ||
            preview.snapshot !== snapshot ||
            preview.expires < Date.now()
          )
            throw Error('计划预览已过期或引用已更改，请重新生成');
          preview = undefined;
          return { parentMaterialIds: allowed, parentGrantDigests };
        }
        if (Array.from(JSON.stringify(payload)).length > 16000)
          throw Error('外发材料超过 16000 字符，请缩减材料后重试');
        const messages = [
          { role: 'system' as const, content: instruction(name) },
          { role: 'user' as const, content: JSON.stringify(payload) },
        ];
        const validate = async () => {
          await check();
          await guard();
          if (
            digest(settings) !== digest(await host.settings()) ||
            digest(data) !== digest(await build())
          )
            throw Error('资料或接收方已变化，请重新审核');
          await check();
        };
        await review(
          host.window(),
          labels[name],
          settings.apiBaseUrl + '/chat/completions · ' + settings.modelName,
          messages,
          signal,
        );
        await validate();
        let output = '';
        const timeout = AbortSignal.timeout(120000);
        await streamChatCompletion(
          settings,
          messages,
          {
            onChunk: () => {},
            onDone: (v) => {
              output = v;
            },
            onError: (msg) => {
              throw Error(msg);
            },
          },
          AbortSignal.any([timeout, signal]),
        );
        if (timeout.aborted) throw Error('模型响应超时，请重试');
        await validate();
        const result = validateOutput(name, output, data);
        if (name === 'planGenerate') {
          preview = { id: requestId, snapshot, expires: Date.now() + 10 * 60_000 };
          return { ...result, previewId: requestId };
        }
        return result;
      } finally {
        host.active.delete(requestId);
      }
    },
  };
}

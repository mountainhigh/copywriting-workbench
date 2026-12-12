import { clipboard, safeStorage, shell, type BrowserWindow } from 'electron';
import { assemble, publicGuard, reader } from './context';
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
  settings(): Promise<Pick<AppSettings, 'apiBaseUrl' | 'modelName' | 'apiKey'>>;
  state(): { encryptedSearchKey?: string; knowledge: Record<string, KnowledgeBaseRecord> };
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
  let mode: EntityMode = 'PERSONAL';
  const used = new Set<string>();
  return {
    scope(next: EntityMode) {
      if (!['PERSONAL', 'ENTERPRISE'].includes(next)) throw Error('主体无效');
      if (next !== mode) for (const c of host.active.values()) c.abort();
      mode = next;
    },
    current: () => mode,
    status: () => ({ hasKey: !!host.state().encryptedSearchKey, verified }),
    async save() {
      await host.license();
      const key = (await clipboard.readText()).trim();
      if (!/^[a-zA-Z0-9_.-]{12,512}$/.test(key)) throw Error('请复制有效的 Brave 搜索密钥');
      if (!(await safeStorage.isAsyncEncryptionAvailable())) throw Error('系统加密暂不可用');
      const state = host.state(),
        previous = state.encryptedSearchKey;
      state.encryptedSearchKey = (await safeStorage.encryptStringAsync(key)).toString('base64');
      verified = false;
      try {
        await host.persist();
      } catch {
        state.encryptedSearchKey = previous;
        throw Error('密钥未保存');
      }
    },
    async open(url: string) {
      const target = safeUrl(url);
      if (!target) throw Error('来源链接不安全');
      await shell.openExternal(target);
    },
    async task(req: TaskRequest) {
      await host.license();
      if (
        !req ||
        req.mode !== mode ||
        typeof req.requestId !== 'string' ||
        !/^[\da-f-]{36}$/i.test(req.requestId) ||
        used.has(req.requestId) ||
        host.active.size ||
        !req.input ||
        typeof req.input !== 'object'
      )
        throw Error('重复请求或工作区已变化，请重试');
      const { task, requestId, input } = req;
      const controller = new AbortController(),
        signal = controller.signal;
      host.active.set(requestId, controller);
      used.add(requestId);
      const get = reader(host.window().webContents);
      const state = host.state();
      async function check() {
        await host.license();
        if (signal.aborted || mode !== req.mode) throw Error('已取消或工作区已变化');
      }
      try {
        if (task === 'search' || task === 'searchTest') {
          const test = task === 'searchTest';
          const data = (test ? { ...TEST_SEARCH, provider: input.provider } : input) as SearchInput;
          const url = searchUrl(data);
          await publicGuard(get, state.knowledge, data.query);
          const cipher = state.encryptedSearchKey;
          if (data.provider === 'brave' && (!cipher || (!test && !verified)))
            throw Error('请先在设置配置并测试 Brave 搜索密钥');
          await review(
            host.window(),
            test ? '搜索连接测试' : '检索公开资料',
            new URL(url).hostname,
            { query: data.query, range: data.range, url },
            signal,
          );
          await check();
          await publicGuard(get, state.knowledge, data.query);
          if (cipher !== state.encryptedSearchKey) throw Error('搜索配置已变化，请重试');
          let key = '';
          if (data.provider === 'brave') {
            try {
              key = (await safeStorage.decryptStringAsync(Buffer.from(cipher!, 'base64'))).result;
            } catch {
              throw Error('无法解密，请重新保存搜索密钥');
            }
          }
          const result = await runSearch(data, mode, key, signal, url);
          await check();
          if (test && data.provider === 'brave' && cipher === state.encryptedSearchKey)
            verified = result.items.length > 0;
          return result;
        }
        if (!Object.hasOwn(tasks, task)) throw Error('任务类型无效');
        const name = task as keyof typeof tasks;
        const settings = await host.settings();
        const data = await assemble(req, get, state.knowledge);
        await publicGuard(get, state.knowledge, JSON.stringify(data));
        const messages = [
          { role: 'system' as const, content: instruction(name) },
          { role: 'user' as const, content: JSON.stringify(data) },
        ];
        const validate = async () => {
          await check();
          await publicGuard(get, state.knowledge, JSON.stringify(data));
          if (
            digest(settings) !== digest(await host.settings()) ||
            digest(data) !== digest(await assemble(req, get, state.knowledge))
          )
            throw Error('资料或接收方已变化，请重新审核');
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
        return validateOutput(name, output, data);
      } finally {
        host.active.delete(requestId);
      }
    },
  };
}

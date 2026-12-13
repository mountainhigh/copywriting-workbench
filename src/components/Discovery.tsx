import { useEffect, useRef, useState } from 'react';
import { Bookmark, Check, ExternalLink, RefreshCw, Search } from 'lucide-react';
import { db } from '../db/database';
import { currentScope, assertCurrent, type Scope, registerLeaveGuard } from '../core/project';
import { commit } from '../db/creative';
import { baseRow, belongs } from '../core/creative';
import {
  manualSource,
  safeUrl,
  type SearchProvider,
  type SearchRange,
  type SearchResponse,
  type SourceItem,
} from '../core/sources';
import type { CreativeContext } from '../types/creative';
import './Discovery.css';

type Props = { ctx: CreativeContext };
const unavailable = { hasKey: false, verified: false };
const providers = { hn: 'Hacker News · 科技社区', brave: 'Brave Web Search' };
const ranges = { pd: '最近 24 小时', pw: '最近 7 天', pm: '最近 30 天' };
const message = (e: unknown) => (e instanceof Error ? e.message : '操作失败，请重试');
const formatTime = (date: string | number) => new Date(date).toLocaleString('zh-CN', { hour12: false });

function useSearchStatus() {
  const [state, setState] = useState(unavailable);
  useEffect(() => {
    const read = () => {
      window.electronAPI
        ?.searchStatus()
        .then(setState)
        .catch(() => setState(unavailable));
    };
    read();
    window.addEventListener('search-settings-changed', read);
    return () => window.removeEventListener('search-settings-changed', read);
  }, []);
  return state;
}

export function SearchSettings({ ctx }: Props) {
  const state = useSearchStatus();
  const [info, setInfo] = useState('');
  const [pending, setPending] = useState(false);
  async function configure(provider?: SearchProvider) {
    if (!window.electronAPI || !ctx.enabled || ctx.busy || pending) return;
    setInfo('');
    setPending(true);
    try {
      if (provider) {
        const result: SearchResponse = await ctx.run('searchTest', { provider });
        const first = result.items[0];
        setInfo(
          first
            ? result.provider + ' 连接成功 · ' + first.title + '（' + first.domain + '）'
            : '未返回有效来源，请稍后重试。',
        );
      } else {
        await window.electronAPI.saveSearchKey();
        setInfo('搜索密钥已加密保存，请测试 Brave 连接。');
      }
    } catch (error) {
      setInfo(message(error));
    } finally {
      setPending(false);
      window.dispatchEvent(new Event('search-settings-changed'));
    }
  }
  const disabled = pending || ctx.busy || !ctx.enabled;
  return (
    <section className="settings-section search-settings">
      <div className="settings-section-title">
        <span className="settings-icon">
          <Search size={16} />
        </span>
        <div>
          <strong>搜索服务</strong>
          <small>独立于模型配置，连接测试使用关键词 AI</small>
        </div>
      </div>
      <div className="search-setting-line">
        <div>
          <strong>Hacker News</strong>
          <small>Algolia 社区检索 · 无需密钥 · 英文为主</small>
        </div>
        <button className="outline-button" disabled={disabled} onClick={() => void configure('hn')}>
          测试社区连接
        </button>
      </div>
      <div className="search-setting-line">
        <div>
          <strong>Brave Web Search</strong>
          <small>{state.verified ? '已验证' : state.hasKey ? '待测试连接' : '未配置搜索密钥'}</small>
        </div>
        <button
          className="outline-button"
          disabled={disabled || !state.hasKey}
          onClick={() => void configure('brave')}
        >
          测试 Brave 连接
        </button>
      </div>
      <p className="privacy-note">
        复制 Brave 搜索密钥后点击下方按钮，由桌面端从剪贴板读取并加密保存。测试通过后可在热点发现中选择
        Brave。
      </p>
      <button
        className="outline-button"
        disabled={disabled || !window.electronAPI}
        onClick={() => void configure()}
      >
        从剪贴板{state.hasKey ? '替换' : '保存'}搜索密钥
      </button>
      {(pending || info) && (
        <p className="settings-status" role="status">
          {pending ? '处理中…' : info}
        </p>
      )}
    </section>
  );
}

// Preserve an immutable source even after the user removes it from favorites.
// The transaction serializes rapid clicks, including two URLs differing only by tracking tags.
async function persist(scope: Scope, item: SourceItem, save: boolean) {
  return commit(scope, [db.sourceItems], async () => {
    if (item.workspaceId !== scope.workspaceId || item.entityMode !== scope.entityMode)
      throw Error('素材不在当前项目');
    const existing = await db.sourceItems
      .where('[workspaceId+canonicalUrlKey]')
      .equals([item.workspaceId, item.canonicalUrlKey])
      .filter(
        (row) =>
          belongs(row, item.entityMode) &&
          row.kind === item.kind &&
          (row.kind === 'SEARCH'
            ? row.provider === item.provider
            : row.title === item.title &&
              row.snippet === item.snippet &&
              row.publishedAt === item.publishedAt),
      )
      .first();
    if (existing) {
      if (save && !existing.isSaved) {
        await db.sourceItems.update(existing.id, {
          isSaved: true,
          revision: (existing.revision ?? 0) + 1,
          updatedAt: Date.now(),
        });
      }
      return existing.id;
    }
    // HN bookmarks keep link metadata only. Community text remains transient.
    const snippet = item.provider === 'Hacker News' ? '' : item.snippet;
    await db.sourceItems.add({ ...item, snippet, isSaved: save });
    return item.id;
  });
}

export function Discovery({ ctx }: Props) {
  return <DiscoveryBody key={currentScope().epoch} ctx={ctx} />;
}

function DiscoveryBody({ ctx }: Props) {
  const scope = currentScope();
  const state = useSearchStatus();
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [provider, setProvider] = useState<SearchProvider>('hn');
  const [range, setRange] = useState<SearchRange>('pw');
  const [keyword, setKeyword] = useState('');
  const [industry, setIndustry] = useState('');
  const [result, setResult] = useState<SearchResponse>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [storage, setStorage] = useState(false);
  const [title, setTitle] = useState('');
  const [snippet, setSnippet] = useState('');
  const [url, setUrl] = useState('');
  const [date, setDate] = useState('');
  useEffect(
    () =>
      registerLeaveGuard(
        () => !(title || snippet || url || date) || confirm('素材尚未保存，放弃并切换？'),
      ),
    [title, snippet, url, date],
  );
  const [picks, setPicks] = useState<string[]>([]);
  const sources = ctx.rows.sourceItems.filter((row) => belongs(row, ctx.mode));
  const saved = sources.filter((x) => x.isSaved);
  const selected = ctx.selected.filter((id) => sources.some((s) => s.id === id));
  const picked = [...selected, ...picks];
  const unavailableBrave = provider === 'brave' && !state.verified;
  const blocked = pending || ctx.busy || !ctx.enabled;
  const query = [keyword.trim(), industry.trim()].filter(Boolean).join(' ');

  const resetResults = () => {
    setResult(undefined);
    setError('');
    setPicks([]);
    setStorage(false);
  };
  const operate = async (fn: () => Promise<void>) => {
    if (blocked) return;
    setPending(true);
    try {
      await fn();
    } catch (e) {
      ctx.toast(message(e));
    } finally {
      setPending(false);
    }
  };

  const search = (refresh: boolean) =>
    operate(async () => {
      if (!keyword.trim() || unavailableBrave) return;
      resetResults();
      try {
        const response: SearchResponse = await ctx.run('search', {
          query,
          range,
          provider,
          refresh,
        });
        assertCurrent(scope);
        setResult(response);
      } catch (e) {
        setError(message(e));
        window.dispatchEvent(new Event('search-settings-changed'));
      }
    });

  function toggle(id: string, stored: boolean) {
    if (!picked.includes(id) && picked.length >= 5) return ctx.toast('最多选择 5 条素材');
    const ids = stored ? selected : picks;
    const commit = stored ? ctx.select : setPicks;
    commit(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  }

  const topics = () =>
    operate(async () => {
      const fresh = result?.items.filter((item) => picks.includes(item.id)) ?? [];
      if (
        fresh.some((item) => !belongs(item, ctx.mode)) ||
        fresh.length !== picks.length ||
        (fresh.length && provider === 'brave' && !storage)
      )
        throw Error('请重新选择当前主体的素材');
      const ids = [...selected];
      for (const row of fresh) ids.push(await persist(scope, row, false));
      await ctx.refresh();
      if (!mounted.current) return;
      assertCurrent(scope);
      ctx.select([...new Set(ids)]);
      ctx.go('topics');
    });

  function card(item: SourceItem, inList: boolean) {
    const existing = inList
      ? item
      : sources.find(
          (x) =>
            x.kind === item.kind &&
            x.provider === item.provider &&
            x.canonicalUrlKey === item.canonicalUrlKey,
        );
    const id = existing?.id ?? item.id;
    const disabled = blocked || (!existing && provider === 'brave' && !storage);
    const star = () =>
      operate(async () => {
        if (existing?.isSaved) {
          await commit(scope, [db.sourceItems], async () => {
            const row = await db.sourceItems.get(existing.id);
            if (!row || !belongs(row, ctx.mode) || row.updatedAt !== existing.updatedAt)
              throw Error('素材已变更，请重新选择');
            await db.sourceItems.update(existing.id, {
              isSaved: false,
              revision: (row.revision ?? 0) + 1,
              updatedAt: Date.now(),
            });
          });
          if (!mounted.current) return;
          assertCurrent(scope);
          ctx.select(selected.filter((x) => x !== id));
          ctx.toast('已取消收藏，原有选题仍可查看来源');
        } else {
          const savedId = await persist(scope, item, true);
          if (!mounted.current) return;
          assertCurrent(scope);
          if (picks.includes(item.id)) {
            setPicks(picks.filter((x) => x !== item.id));
            ctx.select([...selected, savedId]);
          }
          ctx.toast('已收藏素材');
        }
        await ctx.refresh();
      });
    return (
      <article className="discovery-card" key={item.id}>
        <input
          type="checkbox"
          aria-label={'选择素材 ' + item.title}
          disabled={disabled}
          checked={picked.includes(id)}
          onChange={() => toggle(id, !!existing)}
        />
        <div>
          <strong>{item.title}</strong>
          <small>
            {item.kind === 'MANUAL' ? '用户提供' : item.provider}
            {item.domain && ' · ' + item.domain}
            {item.submittedAt && ' · 社区提交 ' + formatTime(item.submittedAt)}
            {item.fetchedAt && ' · 检索 ' + formatTime(item.fetchedAt)}
          </small>
          {item.snippet ? <p>{item.snippet}</p> : <small>无摘要，请查看原文</small>}
          <small>
            {item.verification === 'VERIFIED_DATE' && item.publishedAt
              ? '发布日期 ' + formatTime(item.publishedAt)
              : '发布日期未核实' + (item.publishedAt ? ' · 用户填写 ' + item.publishedAt : '')}
          </small>
        </div>
        <div className="discovery-actions">
          {item.url && safeUrl(item.url) && (
            <button
              type="button"
              className="secondary"
              title={item.url}
              disabled={!window.electronAPI}
              onClick={() =>
                window.electronAPI?.openSource(item.url!).catch((e) => ctx.toast(message(e)))
              }
            >
              <ExternalLink size={13} /> 原文
            </button>
          )}
          <button type="button" className="secondary" onClick={star} disabled={disabled}>
            {existing?.isSaved ? <Check size={13} /> : <Bookmark size={13} />}
            {existing?.isSaved ? '取消收藏' : '收藏'}
          </button>
        </div>
      </article>
    );
  }

  return (
    <div className="discovery stack">
      <section className="panel stack">
        <div className="row">
          <h2>搜索行业动态</h2>
          <button className="secondary" onClick={() => ctx.go('settings')}>
            搜索服务设置
          </button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void search(false);
          }}
        >
          <fieldset className="discovery-fields" disabled={blocked}>
            <select
              aria-label="搜索服务"
              value={provider}
              onChange={(e) => {
                setProvider(e.target.value as SearchProvider);
                resetResults();
              }}
            >
              <option value="hn">{providers.hn}</option>
              <option value="brave">{providers.brave}</option>
            </select>
            <input
              required
              maxLength={160}
              aria-label="关键词"
              placeholder="输入关键词"
              value={keyword}
              onChange={(e) => {
                setKeyword(e.target.value);
                resetResults();
              }}
            />
            <input
              maxLength={78}
              aria-label="行业词"
              placeholder="行业词（可选）"
              value={industry}
              onChange={(e) => {
                setIndustry(e.target.value);
                resetResults();
              }}
            />
            <select
              aria-label="时间范围"
              value={range}
              onChange={(e) => {
                setRange(e.target.value as SearchRange);
                resetResults();
              }}
            >
              {Object.entries(ranges).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
            <button className="primary" type="submit" disabled={unavailableBrave || !keyword.trim()}>
              <Search size={15} /> 搜索
            </button>
          </fieldset>
        </form>
        <div className="row discovery-quick">
          <span className="muted">常用关注词</span>
          {(provider === 'hn'
            ? ['AI', 'Open Source', 'Robotics']
            : ['人工智能', '智能制造', '消费趋势']
          ).map((word) => (
            <button
              key={word}
              className="secondary"
              disabled={blocked}
              onClick={() => {
                setKeyword(word);
                resetResults();
              }}
            >
              {word}
            </button>
          ))}
          {result && (
            <button className="secondary" disabled={blocked} onClick={() => void search(true)}>
              <RefreshCw size={13} /> 刷新
            </button>
          )}
        </div>
        <span className="muted">
          {provider === 'hn'
            ? 'Algolia 检索英文科技社区，中文覆盖有限，时间按社区提交计算。'
            : '按网页发布时间或更新时间筛选，需打开原文核实。'}
          仅发送确认的搜索词，不附带知识库。
        </span>
        {unavailableBrave && (
          <div className="discovery-note">
            {state.hasKey ? '请先在设置中测试 Brave 连接。' : '尚未配置 Brave 搜索密钥，请前往设置。'}
            也可直接添加手动素材。
          </div>
        )}
        {error && (
          <div className="discovery-note" role="alert">
            {error}　可切换搜索服务或手动添加素材。
          </div>
        )}
        {result && (
          <div aria-live="polite">
            <div className="row">
              <strong>
                {result.provider} · {ranges[range]} · {result.items.length} 条来源
              </strong>
              <small className="muted">检索于 {formatTime(result.searchedAt)}</small>
            </div>
            {!result.items.length && <p>没有找到可用来源，请更换关键词或手动添加素材。</p>}
            {result.warnings.map((warning) => (
              <p key={warning} className="muted">
                {warning}
              </p>
            ))}
            {provider === 'brave' && result.items.length > 0 && (
              <label className="row discovery-note">
                <input
                  type="checkbox"
                  checked={storage}
                  onChange={(e) => {
                    setStorage(e.target.checked);
                    if (!e.target.checked) setPicks([]);
                  }}
                />
                已确认本人的 Brave 方案允许保存搜索结果并用于选题。未确认时仅供临时浏览。
              </label>
            )}
            {result.items
              .filter((item) => item.verification === 'VERIFIED_DATE')
              .map((item) => card(item, false))}
            {result.items.some((item) => item.verification === 'UNKNOWN_DATE') && (
              <h3>相关结果 · 原文日期未核实</h3>
            )}
            {result.items
              .filter((item) => item.verification === 'UNKNOWN_DATE')
              .map((item) => card(item, false))}
          </div>
        )}
      </section>

      <section className="panel stack">
        <h2>手动添加素材</h2>
        <input
          disabled={blocked}
          aria-label="素材标题"
          placeholder="素材标题"
          maxLength={250}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <textarea
          disabled={blocked}
          aria-label="摘要或正文"
          placeholder="粘贴有权使用的文章摘要、经历或观点"
          rows={3}
          maxLength={20000}
          value={snippet}
          onChange={(e) => setSnippet(e.target.value)}
        />
        <div className="row discovery-manual">
          <input
            disabled={blocked}
            aria-label="来源链接"
            placeholder="来源链接（可选）"
            maxLength={4096}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <label>日期（可选）</label>
          <input
            disabled={blocked}
            type="date"
            aria-label="来源日期"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
          <button
            className="primary"
            disabled={blocked || !title.trim() || !snippet.trim()}
            onClick={() =>
              void operate(async () => {
                await persist(scope, manualSource(baseRow(ctx.mode), title, snippet, url, date), true);
                await ctx.refresh();
                setTitle('');
                setSnippet('');
                setUrl('');
                setDate('');
                ctx.toast('手动素材已保存至收藏夹');
              })
            }
          >
            保存素材
          </button>
        </div>
      </section>

      <section className="panel">
        <h2>收藏夹 · {saved.length}</h2>
        {saved.length ? (
          saved.map((item) => card(item, true))
        ) : (
          <p className="muted">暂无收藏。搜索或添加素材后，可多选进行选题。</p>
        )}
      </section>
      <footer className="row discovery-footer">
        <strong>已选 {picked.length} / 5 条素材</strong>
        <button
          className="secondary"
          disabled={!picked.length || blocked}
          onClick={() => {
            ctx.select([]);
            setPicks([]);
          }}
        >
          清空选择
        </button>
        <button className="primary" disabled={!picked.length || blocked} onClick={topics}>
          用所选素材策划选题
        </button>
      </footer>
    </div>
  );
}

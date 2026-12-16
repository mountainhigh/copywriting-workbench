import { currentScope, assertCurrent } from '../src/core/project';
import { baseRow, workspace } from '../src/core/creative';
import {
  canonicalUrl,
  safeUrl,
  type SearchInput,
  type SearchResponse,
  type SourceItem,
} from '../src/core/sources';
import type { EntityMode } from '../src/types/workbench';

export const SEARCH_ENDPOINT = 'https://api.search.brave.com/res/v1/web/search';
const HN_ENDPOINT = 'https://hn.algolia.com/api/v1/search';
const TIKHUB_ENDPOINT = 'https://api.tikhub.io/api/v1/douyin/app/v3/fetch_hot_search_list';
export const TEST_SEARCH: SearchInput = { provider: 'hn', query: 'AI', range: 'pw', refresh: true };
const ranges = { pd: 86400, pw: 604800, pm: 2592000 };
const cache = new Map<string, SearchResponse>();

export function searchUrl(input: SearchInput, now = Date.now()): string {
  if (
    !input ||
    !['hn', 'brave', 'tikhub'].includes(input.provider) ||
    !['pd', 'pw', 'pm'].includes(input.range) ||
    typeof input.query !== 'string' ||
    (input.provider !== 'tikhub' && !input.query.trim()) ||
    input.query.length > 240 ||
    /[\u0000-\u001f\u007f]/.test(input.query)
  )
    throw Error('请检查搜索服务、关键词与时间范围');
  const query = input.query.trim();
  if (input.provider === 'tikhub') return TIKHUB_ENDPOINT;
  if (input.provider === 'hn') {
    const after = Math.floor(now / 1000) - ranges[input.range];
    return (
      HN_ENDPOINT +
      '?' +
      new URLSearchParams({
        query,
        tags: 'story',
        numericFilters: 'created_at_i>' + after,
        hitsPerPage: '10',
      })
    );
  }
  return (
    SEARCH_ENDPOINT +
    '?' +
    new URLSearchParams({
      q: query,
      count: '10',
      freshness: input.range,
      text_decorations: 'false',
      spellcheck: 'false',
    })
  );
}

function plainText(value: string) {
  const names: Record<string, string> = {
    quot: '"',
    amp: '&',
    lt: '<',
    gt: '>',
    apos: "'",
    nbsp: ' ',
  };
  return value
    .slice(0, 1500)
    .replace(/<[^>]{0,500}>/g, ' ')
    .replace(/&(quot|amp|lt|gt|apos|nbsp|#x[0-9a-f]+|#[0-9]+);/gi, (raw, code: string) => {
      const key = code.toLowerCase();
      if (names[key]) return names[key];
      const n = key.startsWith('#x') ? parseInt(key.slice(2), 16) : Number(key.slice(1));
      return n >= 32 && n <= 0x10ffff ? String.fromCodePoint(n) : raw;
    })
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}
function timestamp(value: unknown): string | undefined {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    !new Date(value.slice(0, 10)).toISOString().startsWith(value.slice(0, 10))
  )
    return;
  return new Date(value).toISOString();
}

// page_age may mean "last modified". Only accept an unambiguous article publication
// timestamp, never the time the search index or HN received the link.
function publication(schemas: unknown): string | undefined {
  if (!Array.isArray(schemas)) return;
  const dates = new Set<string>();
  for (const schema of schemas) {
    if (!['Article', 'NewsArticle', 'BlogPosting'].includes(schema?.['@type'])) continue;
    const value = timestamp(schema.datePublished);
    if (value) dates.add(value);
  }
  if (dates.size === 1) return [...dates][0];
}

export function parseSearch(
  data: unknown,
  input: SearchInput,
  mode: EntityMode,
  searchedAt = Date.now(),
): SearchResponse {
  const hn = input.provider === 'hn';
  if (input.provider === 'tikhub') {
    const body = data as { code?: number; data?: { word_list?: unknown; hot_list?: unknown; data?: { word_list?: unknown; hot_list?: unknown } } };
    if (body?.code !== undefined && body.code !== 200) throw Error('TikHub 服务返回错误，请检查密钥和服务权限');
    const rows = body?.data?.data?.word_list ?? body?.data?.word_list ?? body?.data?.hot_list ?? body?.data?.data?.hot_list;
    if (!Array.isArray(rows)) throw Error('TikHub 热榜返回格式无法识别');
    const seen = new Set<string>();
    const items: SourceItem[] = [];
    for (const row of rows) {
      const title = typeof row?.word === 'string' ? plainText(row.word) : '';
      if (!title || !title.toLowerCase().includes(input.query.trim().toLowerCase()) || seen.has(title)) continue;
      seen.add(title);
      const url = 'https://www.douyin.com/search/' + encodeURIComponent(title);
      items.push({ ...baseRow(mode), kind: 'SEARCH', provider: 'TikHub · 抖音热榜',
        title, url, domain: 'www.douyin.com', canonicalUrlKey: canonicalUrl(url),
        snippet: typeof row?.label === 'string' ? plainText(row.label) : '',
        verification: 'UNKNOWN_DATE', fetchedAt: searchedAt, query: input.query.trim(), isSaved: false });
      if (items.length >= 10) break;
    }
    return { items, searchedAt, provider: 'TikHub · 抖音热榜',
      warnings: ['按当前热榜关键词筛选；热榜未提供发布时间，时间范围不适用于此来源。链接为抖音搜索页。'] };
  }
  const provider = hn ? 'Hacker News' : 'Brave Web Search';
  const body = data as { hits?: unknown; web?: { results?: unknown }; type?: unknown };
  const hits = hn
    ? body?.hits
    : (body?.web?.results ?? (body?.type === 'search' && !body.web ? [] : undefined));
  if (!Array.isArray(hits)) throw Error('搜索服务返回格式无效，请重试或手动添加素材');
  const items: SourceItem[] = [];
  const seen = new Set<string>();
  const cutoff = searchedAt - ranges[input.range] * 1000;
  for (const hit of hits.slice(0, 10)) {
    const title = typeof hit?.title === 'string' && hit.title.trim();
    const url = safeUrl(hit?.url);
    if (!title || !url) continue;
    const canonicalUrlKey = canonicalUrl(url);
    if (seen.has(canonicalUrlKey)) continue;
    const submittedAt = hn ? timestamp(hit.created_at) : undefined;
    const publishedAt = hn ? undefined : publication(hit.schemas);
    const date = submittedAt ?? publishedAt;
    if (date && (Date.parse(date) < cutoff || Date.parse(date) > searchedAt)) continue;
    seen.add(canonicalUrlKey);
    const description = hn ? hit.story_text : hit.description;
    const snippet = typeof description === 'string' ? plainText(description) : '';
    items.push({
      ...baseRow(mode),
      kind: 'SEARCH',
      provider,
      title: plainText(title),
      url,
      domain: new URL(url).hostname,
      canonicalUrlKey,
      snippet,
      verification: publishedAt ? 'VERIFIED_DATE' : 'UNKNOWN_DATE',
      publishedAt,
      dateEvidence: publishedAt ? 'schema.org datePublished' : undefined,
      submittedAt,
      fetchedAt: searchedAt,
      query: input.query.trim(),
      isSaved: false,
    });
  }
  const warnings: string[] = [];
  if (items.some((item) => !item.publishedAt)) {
    warnings.push(
      hn
        ? '时间范围按社区提交时间筛选，原文发布日期未核实。'
        : '部分网页仅提供更新时间，未计入已核实发布日期的结果。',
    );
  }
  return { provider, items, searchedAt, warnings };
}

export async function runSearch(
  input: SearchInput,
  mode: EntityMode,
  key: string,
  signal: AbortSignal,
  preparedUrl?: string,
  configVersion = 0,
): Promise<SearchResponse> {
  const scope = currentScope();
  const expected = searchUrl(input);
  const hn = input.provider === 'hn';
  const url = preparedUrl ?? expected;
  // HN's time boundary is part of the reviewed URL. Keep the exact second the user confirmed.
  const after =
    hn && new URL(url).searchParams.get('numericFilters')?.match(/^created_at_i>(\d+)$/)?.[1];
  const snapshot = after ? (Number(after) + ranges[input.range]) * 1000 : Date.now();
  if (searchUrl(input, snapshot) !== url || Math.abs(Date.now() - snapshot) > 10 * 60_000) {
    throw Error('搜索条件已变化，请重新确认');
  }
  if (signal.aborted) throw Error('已取消搜索');
  if (!hn && !key?.trim()) throw Error('请先在设置中配置搜索密钥');
  const cacheKey = JSON.stringify([
    workspace(mode),
    scope.epoch,
    configVersion,
    input.provider,
    input.query,
    input.range,
  ]);
  const last = cache.get(cacheKey);
  if (hn && !input.refresh && last && Date.now() - last.searchedAt < 5 * 60_000) return last;
  const timeout = AbortSignal.timeout(15_000);
  let response: Response;
  let data: unknown;
  try {
    response = await fetch(url, {
      headers: hn
        ? { Accept: 'application/json' }
        : input.provider === 'tikhub'
          ? { Accept: 'application/json', Authorization: 'Bearer ' + key.trim() }
          : { Accept: 'application/json', 'X-Subscription-Token': key.trim() },
      signal: AbortSignal.any([signal, timeout]),
      redirect: 'error',
    });
    if (response.ok) data = await response.json();
    else await response.body?.cancel();
  } catch (error) {
    if (signal.aborted) throw Error('已取消搜索');
    if (timeout.aborted) throw Error('搜索超时，请重试或手动添加素材');
    if (error instanceof SyntaxError) throw Error('搜索服务返回格式无效，请重试或手动添加素材');
    throw Error('无法连接搜索服务，请检查网络或手动添加素材');
  }
  if (signal.aborted) throw Error('已取消搜索');
  if ([401, 403].includes(response.status) || (!hn && response.status === 422)) {
    throw Error(hn ? '社区搜索服务拒绝访问，请稍后重试' : '请检查搜索密钥及服务权限');
  }
  if (response.status === 429) throw Error('搜索请求过于频繁，请稍后重试');
  if (!response.ok) throw Error('搜索服务暂不可用，请重试或手动添加素材');
  assertCurrent(scope);
  const result = parseSearch(data, input, mode);
  if (!hn && JSON.stringify(result).includes(key.trim())) throw Error('搜索结果含敏感内容，已阻止显示');
  // The default Brave terms permit only transient use, so never cache their results.
  if (hn) {
    cache.set(cacheKey, result);
    if (cache.size > 20) cache.delete(cache.keys().next().value!);
  }
  return result;
}

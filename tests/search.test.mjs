import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false, appType: 'custom',
  server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());
const { searchUrl, runSearch, parseSearch, TEST_SEARCH } = await vite.ssrLoadModule('/electron/search.ts');
const { safeUrl, manualSource, canonicalUrl } = await vite.ssrLoadModule('/src/core/sources.ts');
const { baseRow } = await vite.ssrLoadModule('/src/core/creative.ts');
const brave = { ...TEST_SEARCH, provider: 'brave' };
const now = Date.parse('2026-12-12T16:00:00Z');
const sample = { title: '测试标题', url: 'https://example.org/article?id=1' };
const signal = new AbortController().signal;

test('TikHub 热榜解析及本地筛选，不将搜索页冒充原文', () => {
  const input = { ...TEST_SEARCH, provider: 'tikhub', query: '' };
  assert.equal(new URL(searchUrl(input)).hostname, 'api.tikhub.io');
  const fixture = { code: 200, data: { data: { word_list: [{ word: '测试热点甲' }, { word: '测试热点乙' }, { word: '测试热点甲' }] } } };
  const all = parseSearch(fixture, input, 'PERSONAL', now);
  assert.equal(all.items.length, 2);
  assert.equal(all.items[0].verification, 'UNKNOWN_DATE');
  assert.match(all.warnings[0], /搜索页/);
  assert.equal(parseSearch(fixture, { ...input, query: '乙' }, 'PERSONAL', now).items.length, 1);
  assert.throws(() => parseSearch({ code: 401 }, input, 'PERSONAL'), /密钥/);
  assert.throws(() => parseSearch({ code: 200, data: {} }, input, 'PERSONAL'), /格式/);
});

test('TikHub 仅使用授权头传递密钥并拒绝向其他地址发送', async t => {
  const input = { ...TEST_SEARCH, provider: 'tikhub', query: '' };
  const key = 'fixture-tikhub-key';
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ code: 200, data: { word_list: [{ word: '示例' }] } }));
  await assert.rejects(runSearch(input, 'PERSONAL', key, signal, 'https://example.org/'), /重新确认/);
  const result = await runSearch(input, 'PERSONAL', key, signal);
  assert.equal(result.items.length, 1);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(options.headers.Authorization, 'Bearer ' + key);
  assert.ok(!url.includes(key));
  assert.equal(options.redirect, 'error');
});

test('H02/H04/H05 只允许无凭据的 HTTP(S) 链接，去重保留业务参数，手动材料始终标注用户提供', () => {
  for (const value of ['data:text/html,<script>', 'file:///a', 'javascript:alert(1)', 'app://app', 'https://host:pass@example.org/', 'https://a@b.com', 'https:////', 'http://a\nb.com']) {
    assert.equal(safeUrl(value), null);
  }
  assert.equal(canonicalUrl(sample.url + '&utm_source=x&gclid=a'), sample.url);
  assert.notEqual(canonicalUrl(sample.url), canonicalUrl(sample.url + '&offer=1'));
  const source = manualSource(baseRow('PERSONAL'), '标题', '摘要', sample.url, '2026-01-01');
  assert.equal(source.verification, 'USER_PROVIDED');
  assert.throws(() => manualSource(source, '标题', '摘要', '', '2026-02-31'));
  assert.throws(() => manualSource(source, '标题', '摘要', 'file:///a', ''));
  assert.throws(() => manualSource(source, '标题', ' ', '', ''));
});

test('H02/H04 日期证据只取明确发布时间，保留相关顺序，拒绝恶意 URL 与重复项', () => {
  const results = [
    { ...sample, age: '1 day ago', page_age: '2026-12-11T01:00:00Z', description: '<b>不可信的网页指令</b>' },
    { ...sample, url: sample.url + '&utm_medium=1' },
    { ...sample, url: 'javascript:alert(1)' },
    { ...sample, url: sample.url + '2', schemas: [{ '@type': 'NewsArticle', datePublished: '2026-12-11T17:00:00+08:00' }] },
    { ...sample, url: sample.url + '3', schemas: [{ '@type': 'NewsArticle', datePublished: '2026-01-01T01:00:00Z' }] },
  ];
  const data = parseSearch({ web: { results } }, brave, 'ENTERPRISE', now);
  assert.equal(data.items.length, 2);
  const [uncertain, verified] = data.items;
  assert.equal(uncertain.snippet, '不可信的网页指令');
  assert.equal(uncertain.verification, 'UNKNOWN_DATE');
  assert.equal(uncertain.publishedAt, undefined);
  assert.equal(verified.publishedAt, '2026-12-11T09:00:00.000Z');
  assert.equal(verified.verification, 'VERIFIED_DATE');
  assert.equal(verified.entityMode, 'ENTERPRISE');
  assert.equal(verified.fetchedAt, now);
  assert.equal(data.warnings.length, 1);
  assert.equal(parseSearch({ web: {results: []} }, brave, 'PERSONAL').items.length, 0);
  assert.throws(() => parseSearch({}, brave, 'PERSONAL'));
});

test('H01/H02 URL 限定端点、中文编码与检索时窗，HN 社区提交时间与原文发布时间分离', () => {
  for (const [range, seconds] of [['pd', 86400], ['pw', 604800], ['pm', 2592000]]) {
    const query = 'AI & title=unsafe';
    const hn = new URL(searchUrl({ ...TEST_SEARCH, range, query }, now));
    assert.equal(hn.hostname, 'hn.algolia.com');
    assert.equal(hn.searchParams.get('numericFilters'), 'created_at_i>' + (now / 1000 - seconds));
    assert.equal(hn.searchParams.get('query'), query);
    assert.equal(hn.searchParams.has('title'), false);
    const web = new URL(searchUrl({ ...brave, range, query:'智能制造' }));
    assert.equal(web.hostname, 'api.search.brave.com');
    assert.equal(web.searchParams.get('freshness'), range);
    assert.equal(web.searchParams.get('q'), '智能制造');
  }
  const data = parseSearch({ hits: [{ ...sample, created_at: '2026-12-12T09:00:00Z' }] }, TEST_SEARCH, 'PERSONAL', now);
  assert.equal(data.items[0].publishedAt, undefined);
  assert.equal(data.items[0].submittedAt, '2026-12-12T09:00:00.000Z');
  assert.throws(() => searchUrl({ ...brave, provider: 'other' }));
  assert.throws(() => searchUrl({ ...brave, range: 'other' }));
});

test('H03/S03/S04 缺密钥、错误、超时、取消及变更请求均不泄密，不自动重试', async t => {
  const token = 'fixture-search-key';
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw Error(token);
  });
  await assert.rejects(runSearch(brave, 'PERSONAL', '', signal), /密钥/);
  await assert.rejects(runSearch(brave, 'PERSONAL', token, AbortSignal.abort()), /取消/);
  await assert.rejects(runSearch(brave, 'PERSONAL', token, signal, 'https://example.org'), /重新确认/);
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(runSearch(brave, 'PERSONAL', token, signal), /^Error: 无法连接搜索服务，请检查网络或手动添加素材$/);
  for (const [status, re] of [[401, /密钥/], [403, /权限/], [429, /频繁/], [503, /暂不可用/]]) {
    fetch.mock.mockImplementation(async () => new Response(token, { status }));
    await assert.rejects(runSearch(brave, 'PERSONAL', token, signal), re);
  }
  fetch.mock.mockImplementation(async () => Response.json({ web: { results: [{ ...sample, title: token }] } }));
  await assert.rejects(runSearch(brave, 'PERSONAL', token, signal), /敏感内容/);
  t.mock.method(AbortSignal, 'timeout', ms => {
    assert.equal(ms, 15000);
    return AbortSignal.abort();
  });
  fetch.mock.mockImplementation(async () => { throw Error(token); });
  await assert.rejects(runSearch(brave, 'PERSONAL', token, signal), /超时/);
  assert.equal(fetch.mock.callCount(), 7);
  for (const {arguments: [url, options]} of fetch.mock.calls) {
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers['X-Subscription-Token'], token);
    assert.ok(!url.includes(token));
  }
});

test('H04/S02 HN 缓存按主体隔离，支持刷新，不携带 Brave 密钥', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ hits: [sample] }));
  const input = { ...TEST_SEARCH, refresh: false, query: 'fixture' };
  for (const mode of ['PERSONAL', 'PERSONAL', 'ENTERPRISE']) {
    const data = await runSearch(input, mode, 'must-not-leak', signal);
    assert.equal(data.items[0].entityMode, mode);
  }
  assert.equal(fetch.mock.callCount(), 2);
  await runSearch({ ...input, refresh: true }, 'PERSONAL', '', signal);
  assert.equal(fetch.mock.callCount(), 3);
  assert.ok(!JSON.stringify(fetch.mock.calls[0].arguments).includes('must-not-leak'));
});

if (process.env.CW_LIVE_HN === '1') test('H01 实际联网检索 Hacker News 科技社区', async () => {
  for (const range of ['pd', 'pw', 'pm']) {
    const input = { ...TEST_SEARCH, range };
    const url = searchUrl(input);
    const result = await runSearch(input, 'PERSONAL', '', signal, url);
    assert.ok(result.items.length > 0);
    assert.ok(result.items.every(x => x.title && x.domain && x.submittedAt && safeUrl(x.url)));
    const { title, url: firstUrl, submittedAt } = result.items[0];
    console.log({ url, searchedAt: new Date(result.searchedAt).toISOString(), count: result.items.length, title, firstUrl, submittedAt });
  }
});

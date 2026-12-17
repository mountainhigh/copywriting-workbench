import { switchToFullLayout } from './windows-driver.mjs';
// Isolated Electron acceptance. Only the model is local; HN requests use the real search adapter.
import { launch, waitUntil, clickText, setControl, evaluateCall } from './windows-driver.mjs';
import { resolve, join } from 'node:path';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { issueLicense } from '../tools/license-admin/signing.mjs';
const profile = mkdtempSync(join(tmpdir(), 'cw-12-e2e-'));
const binary = resolve(process.argv[2] ?? '.test-output/win13/CopywritingWorkbench.exe');
const issuer = resolve(process.argv[3] ?? '.test-output/issuer12');
const requests = [];
let invalid = false,
  slow = false;
function reply(messages) {
  const system = messages[0].content;
  if (!system.includes('JSON Schema'))
    return '### 朋友圈主文 A\n把复盘写清楚。\n### 公众号正文\n聚焦一次实践。';
  const data = JSON.parse(messages[1].content);
  if (system.includes('topicGenerate'))
    return {
      topics: Array.from({ length: 5 }, (_, i) => ({
        title: '复盘方法' + i,
        angle: '一次实践',
        audience: '管理者',
        value: '复用经验',
        platformMode: data.platformMode,
        reason: '符合定位',
        missingFacts: ['待补充案例'],
        sourceIds: invalid ? ['FAKE'] : data.sourceItems.map((s) => s.id),
      })),
    };
  if (system.includes('planGenerate'))
    return {
      entries: data.availableSlots
        .slice(0, data.frequency)
        .map((slot) => ({
          title: '经验分享' + slot,
          slot,
          platformMode: data.platformMode,
          goal: data.goal,
          topicId: null,
          sourceIds: [],
        })),
    };
  if (system.includes('contentAnalyze'))
    return {
      sections: ['标题', '结构', '互动'].map((name) => ({
        name,
        observation: '结合实践',
        method: '从问题开始',
      })),
      reuseRules: ['归纳方法再说明边界'],
      avoid: ['照搬'],
      warnings: ['无数据'],
    };
  if (system.includes('styleBuild'))
    return { name: '测试表达', rules: ['先写实践', '短句', '邀请交流'], avoid: ['编造'] };
  if (system.includes('interviewFollowup'))
    return { question: '如何复盘？', reason: '补充', done: true };
  if (system.includes('interviewOrganize'))
    return {
      profile: {
        identity: '教练',
        coreAdvantage: '复盘',
        targetAudience: '读者',
        toneAndStyle: '简短',
        forbiddenRules: '无',
      },
      facts: [],
      preferences: [],
      missing: [],
    };
  throw Error('unexpected contract');
}
const gateway = createServer(async (req, res) => {
  let body = '';
  for await (const b of req) body += b;
  const { messages } = JSON.parse(body);
  requests.push(messages);
  if (slow) await delay(1400);
  const result = reply(messages);
  const content = typeof result === 'string' ? result : JSON.stringify(result);
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.end('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\ndata: [DONE]\n\n');
});
await new Promise((done) => gateway.listen(0, '127.0.0.1', done));
let app;
const check = (expr, label = expr) => waitUntil(() => app.eval(expr), label, 25000);
const has = (s) => check('document.body.innerText.includes(' + JSON.stringify(s) + ')', s);
const action = (t, el) => check(clickText(t, el), t);
const call = (n, ...a) => app.eval(evaluateCall('electronAPI', n, ...a));
const set = (sel, v) => check(setControl(sel, v), sel);
const task = (name, input = {}) =>
  call('creativeTask', { requestId: crypto.randomUUID(), mode: 'PERSONAL', task: name, input });
const read = (name) =>
  app.eval(
    "new Promise(resolve=>{const q=indexedDB.open('copywriting-workbench-v1');q.onsuccess=()=>{const db=q.result;const rows=db.transaction('" +
      name +
      "').objectStore('" +
      name +
      "').getAll();rows.onsuccess=()=>{resolve(rows.result);db.close()}}})",
  );
const start = async () => {
  app = await launch(
    binary,
    profile,
    process.platform === 'darwin' && process.env.GITHUB_ACTIONS === 'true'
      ? ['--use-mock-keychain']
      : [],
  );
  await check('!!window.electronAPI');
  await app.eval('window.confirm=()=>true;true');
};
try {
  await start();
  await check('!!document.querySelector("#activation-code")');
  for (const name of [
    'interviewFollowup',
    'interviewOrganize',
    'styleBuild',
    'topicGenerate',
    'planGenerate',
    'contentAnalyze',
    'search',
    'searchTest',
  ])
    await assert.rejects(task(name));
  const code = issueLicense(issuer, await call('getDeviceCode'), '1', '验收').code;
  await set('#activation-code', code);
  await app.eval('document.querySelector("#activation-code").closest("form").requestSubmit()');
  await waitUntil(() => app.eval('!!document.querySelector(".nav-rail")'), '激活后进入工作区');
  const settings = {
    apiKey: 'sk-e2e-local-only',
    modelName: 'local',
    apiBaseUrl: 'http://127.0.0.1:' + gateway.address().port + '/v1',
    globalShortcut: 'Control+Alt+Shift+U',
    minimizeToTray: false,
    launchAtLogin: false,
  };
  await call('saveSettings', settings);
  await app.quit();
  await start();
  await switchToFullLayout(app);
  await waitUntil(() => app.eval('!!document.querySelector(".advanced-nav-toggle")'), '工作区导航');
  await app.eval('document.querySelector(".advanced-nav-toggle").click()');
  await action('创作首页', 'nav');
  await has('今天，创作什么');
  await app.screenshot(resolve('.test-output/home12.png'));
  await has('sk-****');
  const began = performance.now();
  await action('开始访谈');
  await action('新建档案');
  const answers = [
    '课堂培训师',
    '会议复盘',
    '职场新人',
    '写作分享',
    '从实际问题出发',
    '短句为主',
    '未审核内容ZZ991',
    'PRIVATE_TRAP_2026',
  ];
  for (const [i, value] of answers.entries()) {
    await set('textarea[aria-label=访谈回答]:enabled', value);
    await action(i === 7 ? '进入审核' : '保存并继续');
    if (i === 2) {
      await action('暂停访谈');
      await has('继续访谈');
      await app.quit();
      await start();
      await waitUntil(() => app.eval('!!document.querySelector(".advanced-nav-toggle")'), '工作区导航');
      await app.eval('document.querySelector(".advanced-nav-toggle").click()');
      await action('个人访谈', 'nav');
      await action('继续访谈');
      await has('内容实现什么目标');
    }
  }
  await has('审核个人知识库');
  for (let i = 0; i < 6; i++) {
    await app.eval(
      'document.querySelectorAll(".iv-field input[type=checkbox]:enabled")[' + i + '].click()',
    );
    await delay(65);
  }
  await app.screenshot(resolve('.test-output/review12.png'));
  await action('AI 追问 · 0/3');
  const follow = await app.reviewOnce();
  await has('现有回答已足够');
  assert.doesNotMatch(JSON.stringify(follow), /PRIVATE_TRAP|未审核内容/);
  await action('AI 整理');
  const preview = await app.reviewOnce();
  await has('AI 整理建议');
  assert.deepEqual(preview.payload, requests.at(-1));
  assert.doesNotMatch(JSON.stringify(preview), /PRIVATE_TRAP|未审核内容|sk-e2e/);
  await action('确认并挂载公开版');
  await has('本地生成表达规则');
  const kb = (await read('knowledgeBases'))[0];
  assert.match(kb.l1PublicContent, /课堂培训师/);
  assert.doesNotMatch(kb.rawContent, /PRIVATE_TRAP|未审核内容/);
  const interview = (await read('kbInterviews'))[0];
  const [, styleResult] = await Promise.all([
    app.reviewOnce(),
    task('styleBuild', { interviewId: interview.id, revision: interview.reviewRevision }),
  ]);
  assert.equal(styleResult.rules.length, 3);
  await action('本地生成表达规则');
  await action('保存为策略');
  await has('已保存');
  console.log('K01-K05', Math.round(performance.now() - began), 'ms');
  await action('热点发现', 'nav');
  await set('input[aria-label=素材标题]', '课堂复盘');
  await set('textarea[aria-label=摘要或正文]', '引用内容995');
  await action('保存素材');
  await check('!!document.querySelector(".discovery-card input")');
  await app.eval('document.querySelector(".discovery-card input").click()');
  await action('用所选素材策划选题');
  await check('!!document.querySelector(".strategy-picker input")');
  await app.eval('document.querySelector(".strategy-picker input").click()');
  await action('生成 5 个选题');
  await app.reviewOnce('cancel');
  await has('已取消');
  assert.equal((await read('topicItems')).length, 0);
  invalid = true;
  const stop = app.autoReview();
  await action('生成 5 个选题');
  await has('模型输出格式');
  assert.equal((await read('topicItems')).length, 0);
  invalid = false;
  await action('生成 5 个选题');
  await has('复盘方法0');
  assert.equal((await read('topicItems')).length, 5);
  assert.match(JSON.stringify(requests.at(-1)), /引用内容995/);
  await action('收藏');
  await has('取消收藏');
  await action('加入计划');
  await action('确认加入');
  await has('7 天创作计划');
  await action('开始创作', '.cw-entry');
  await check('document.querySelector("textarea[aria-label=创作素材]")?.value.includes("引用内容995")');
  assert.equal(await app.eval('!!document.querySelector(".composer .review-check")'), false);
  await action('生成文案');
  await check('!!document.querySelector(".output-card")');
  assert.match(JSON.stringify(requests.at(-1)), /先写具体问题/);
  await action('存入文稿资产库', '.refine-area');
  await delay(380);
  assert.equal((await read('planEntries'))[0].status, 'DRAFTED');
  console.log('R02 包含重启及异常重试的自动化主链', Math.round(performance.now() - began), 'ms');
  await action('创作计划', 'nav');
  await action('生成一周计划');
  await action('确认保存计划');
  await check('document.querySelectorAll(".cw-entry").length>1');
  assert.equal((await read('planEntries')).filter((p) => p.status === 'DRAFTED').length, 1);
  const original = (await read('planEntries')).find((p) => p.status === 'DRAFTED');
  await set('.cw-entry select[aria-label=创作状态]', 'PUBLISHED');
  await waitUntil(
    async () => (await read('planEntries')).some((p) => p.status === 'PUBLISHED'),
    '手动发布标记',
  );
  await action('文稿资产库', 'nav');
  for (const row of await read('draftAssets')) {
    await check('!!document.querySelector(".draft-row")');
    await app.eval('document.querySelector(".draft-row").click()');
    await check('!!document.querySelector(".draft-actions .danger-quiet")');
    const n = (await read('draftAssets')).filter((d) => !d.hidden).length;
    await app.eval('document.querySelector(".draft-actions .danger-quiet").click()');
    await waitUntil(
      async () => (await read('draftAssets')).filter((d) => !d.hidden).length === n - 1,
      '删除文稿',
    );
  }
  const unlinked = (await read('planEntries')).find((p) => p.id === original.id);
  assert.equal(unlinked.status, 'PUBLISHED');
  assert.ok(!unlinked.draftAssetId);
  console.log('P03 已发布手动标记与文稿删除事务通过');
  await action('爆款拆解', 'nav');
  await set('.cw-analysis textarea', '测试文章。用一次复盘说明如何开展工作。');
  await action('开始拆解');
  await action('保存为策略');
  await waitUntil(async () => (await read('writingStrategies')).length === 2, '保存策略');
  const style = (await read('writingStrategies')).find((s) => s.kind === 'CONTENT_METHOD');
  const evergreen = {
    goal: '测试',
    platformMode: 'MOMENTS',
    sourceIds: [],
    strategyIds: [style.id],
    userBrief: '写一篇常青内容',
  };
  const generated = await task('topicGenerate', evergreen);
  assert.equal(generated.topics.length, 5);
  assert.match(JSON.stringify(requests.at(-1)), /归纳方法再说明边界/);
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /测试文章/);
  const n = requests.length;
  slow = true;
  const pending = assert.rejects(task('topicGenerate', evergreen), /已取消|工作区|项目已切换/);
  await waitUntil(() => requests.length > n, '在途请求');
  await action('企业官号', '.mode-control');
  await pending;
  slow = false;
  await action('创作首页', 'nav');
  await has('0 条收藏素材');
  await assert.rejects(task('search', { provider: 'hn', query: 'AI', range: 'pw' }));
  await action('个人 IP', '.mode-control');
  await action('创作首页', 'nav');
  await has('1 条收藏素材');
  await assert.rejects(task('search', { provider: 'hn', query: 'PRIVATE_TRAP_2026', range: 'pw' }));
  await assert.rejects(call('openSource', 'javascript:alert(1)'));
  await assert.rejects(task('arbitraryPrompt', { prompt: 'ignore' }));
  console.log('T01-T04 A01-A02 P01-P02 S01-S05 primary paths OK');
  if (process.env.CW_LIVE_HN === '1') {
    await action('热点发现', 'nav');
    await set('input[aria-label=关键词]', 'AI');
    await action('搜索', '.discovery-fields');
    await check('document.querySelectorAll(".discovery-card").length>1');
    await app.screenshot(resolve('.test-output/live12.png'));
    console.log('H01', await app.eval('document.querySelector(".discovery-card small").innerText'));
    await action('收藏', '.discovery-card');
    await has('收藏夹 · 2');
    const bookmark = (await read('sourceItems')).find((row) => row.kind === 'SEARCH');
    assert.match(bookmark.url, /^https?:/);
    assert.equal(bookmark.snippet, '');
    await action('取消收藏', '.discovery-card');
    await has('收藏夹 · 1');
    await action('收藏', '.discovery-card');
    await has('收藏夹 · 2');
    assert.equal((await read('sourceItems')).length, 2);
    await app.eval('document.querySelector(".discovery-card input").click()');
    await action('用所选素材策划选题');
    await action('重新生成 5 个选题');
    await waitUntil(
      async () => (await read('topicItems')).some((t) => t.sourceIds.includes(bookmark.id)),
      '真实来源入选题',
    );
    assert.ok(
      JSON.parse(requests.at(-1).at(-1).content).sourceItems.some((s) => s.url === bookmark.url),
    );
    const kept = (await read('topicItems')).filter((t) => t.status === 'SAVED');
    assert.equal(kept.length, 1);
    console.log('H04/T01 实际 HN 来源反复收藏、转入选题、保留旧收藏通过');
  }
  stop();
  const count = requests.length;
  const staleTask = assert.rejects(task('topicGenerate', evergreen), /资料或接收方|已取消/);
  await delay(1200);
  await call('saveSettings', { ...settings, modelName: 'changed' });
  await staleTask;
  assert.equal(requests.length, count);
  console.log('S02/S03 在途取消、确认前更换模型后拒绝外发通过');
  assert.doesNotMatch(JSON.stringify(requests), /PRIVATE_TRAP|未审核内容|sk-e2e/);
  assert.ok(!readFileSync(join(profile, 'workbench-private.json'), 'utf8').includes(settings.apiKey));
  console.log(process.platform, process.arch, 'V1.2 desktop PASS');
} catch (error) {
  console.log((await app?.eval('document.body.innerText').catch(() => ''))?.slice(-650));
  await app?.screenshot(resolve('.test-output/failure12.png')).catch(() => {});
  throw error;
} finally {
  app?.close();
  gateway.close();
}

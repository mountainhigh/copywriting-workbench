import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { clickText, launch, setControl, waitUntil } from './windows-driver.mjs';

const browser = [
  process.env.CW_BROWSER_EXE,
  join(process.env.ProgramFiles ?? 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')
].find(file => file && existsSync(file));
if (!browser) throw new Error('请通过 CW_BROWSER_EXE 指定 Chrome 或 Edge 的路径。');
const outputDir = resolve(process.argv[2] ?? 'dist');
const scratch = mkdtempSync(join(tmpdir(), 'cw-web-test-'));
const localKey = 'sk-fixture-local-7788';
const vipKey = 'sk-fixture-vip-1234';
const requests = [];
const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
};
let url;
let activeProfile;
const openPage = (profile, page) => launch(browser, profile, [
  '--headless=new', '--window-size=1280,820', '--disable-background-networking',
  '--disable-sync', '--no-first-run', '--no-default-browser-check', page
]);

const server = createServer(async (request, response) => {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  if (pathname === '/v1/chat/completions') {
    let body = '';
    for await (const chunk of request) body += chunk;
    requests.push({
      bearer: request.headers.authorization,
      data: JSON.parse(body),
    });
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write(
      'data: {"choices":[{"delta":{"content":"### 朋友圈主文 A\\nWeb 网关测试正文"}}]}\n\n'
    );
    response.end(
      'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5}}\n\ndata: [DONE]\n\n'
    );
    return;
  }
  const file = resolve(
    outputDir,
    '.' + (pathname === '/' ? '/index.html' : pathname)
  );
  try {
    if (!file.startsWith(outputDir + sep)) throw new Error();
    response.writeHead(200, {
      'Content-Type': mime[extname(file)] ?? 'application/octet-stream',
    });
    response.end(readFileSync(file));
  } catch {
    if (!response.headersSent) response.writeHead(404);
    response.end();
  }
});
const checked = (app, selector) =>
  waitUntil(
    () =>
      app.eval(`Boolean(document.querySelector(${JSON.stringify(selector)}))`),
    selector,
    45_000
  );
const text = (app, value, within = 'body') =>
  app.eval(clickText(value, within));
let current;
try {
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  url = 'http://127.0.0.1:' + server.address().port;
  activeProfile = join(scratch, 'first');
  mkdirSync(activeProfile);
  current = await openPage(activeProfile, url);
  await current.downloadTo(activeProfile);
  await checked(current, '#gateway-pass-key');
  assert.equal(await current.eval('typeof window.electronAPI'), 'undefined');
  assert.equal(
    await current.eval('document.querySelector("dialog details").open'),
    false
  );
  assert.match(
    await current.eval('document.querySelector("[name=gatewayBaseUrl]").value'),
    /token\.zhisuaninfo\.com/
  );
  assert.equal(
    await current.eval('document.querySelector("[name=gatewayModel]").value'),
    'DeepSeek-V4.1-Flash'
  );
  await text(current, '暂不填 Key，先进入本地演示体验模式', 'dialog');
  await text(current, '企业协同版', '.topbar');
  await checked(current, '#enterprise-edition-title');
  assert.match(
    await current.eval('document.querySelector("dialog").textContent'),
    /飞书、钉钉和 ERP/
  );
  await current.eval(
    'document.querySelector("dialog button[aria-label=关闭]").click()'
  );
  await current.eval(
    setControl('textarea[aria-label=创作素材]', '本地演示素材')
  );
  await text(current, '生成文案', '.composer');
  await checked(current, '.output-card');
  assert.equal(requests.length, 0);

  await text(current, '绑定专属 Key', '.preview-ribbon');
  await checked(current, '#gateway-pass-key');
  await current.eval('document.querySelector("dialog details").open = true');
  await current.eval(setControl('#gateway-pass-key', localKey));
  await current.eval(setControl('[name=gatewayBaseUrl]', url + '/v1'));
  await text(current, '立即激活使用', 'dialog');
  await waitUntil(
    () => current.eval('!document.querySelector("dialog[open]")'),
    '绑定模型 Key'
  );
  await current.eval(
    setControl(
      'textarea[aria-label=创作素材]',
      '浏览器模型真实请求使用模拟网关'
    )
  );
  await current.eval(
    'document.querySelector(".composer .review-check input").click()'
  );
  await text(current, '生成文案', '.composer');
  await waitUntil(
    () =>
      current.eval(
        'document.querySelector(".output-card-body")?.textContent.includes("Web 网关测试正文")'
      ),
    '模拟网关响应'
  );
  assert.equal(requests.length, 1);
  assert.equal(requests[0].bearer, 'Bearer ' + localKey);
  await text(current, 'Token 余额/消耗', '.topbar');
  await waitUntil(
    () =>
      current.eval(
        'document.querySelector("dialog")?.textContent.includes("sk-****7788")'
      ),
    '脱敏 Key'
  );
  assert.match(
    await current.eval('document.querySelector("dialog").textContent'),
    /缺少已确认单价/
  );
  assert.equal(
    await current.eval(
      `JSON.stringify(localStorage).includes(${JSON.stringify(localKey)})`
    ),
    false
  );
  await text(current, '打开高级设置', 'dialog');
  await checked(current, '#settings-title');
  assert.equal(
    await current.eval(
      'document.querySelector(".settings-modal").textContent.includes("最小化到托盘")'
    ),
    false
  );
  await current.eval(
    'document.querySelector(".settings-modal button[aria-label=关闭]").click()'
  );

  await text(current, '存入文稿资产库', '.output-cards');
  await text(current, '文稿库', '.nav-rail');
  await checked(current, '.draft-row');
  await current.eval('document.querySelector(".draft-row").click()');
  await text(current, '导出 Word (.doc)', '.draft-actions');
  const found = await waitUntil(async () => {
    const { readdir } = await import('node:fs/promises');
    return (await readdir(activeProfile)).find((name) => name.endsWith('.doc'));
  }, '下载 .doc');
  assert.match(
    readFileSync(join(activeProfile, found), 'utf8'),
    /Web 网关测试正文/
  );
  await text(current, '导出 Markdown', '.draft-actions');
  const markdown = await waitUntil(async () => {
    const { readdir } = await import('node:fs/promises');
    return (await readdir(activeProfile)).find(name => name.endsWith('.md'));
  }, '下载 .md');
  assert.match(readFileSync(join(activeProfile, markdown), 'utf8'), /Web 网关测试正文/);

  await current.eval('document.querySelector(".topbar button[aria-label=打开设置]").click()');
  await text(current, '导出本机数据备份 JSON', '.settings-modal');
  const backupName = await waitUntil(async () => {
    const { readdir } = await import('node:fs/promises');
    return (await readdir(activeProfile)).find(name => name.endsWith('.json'));
  }, '下载 .json 备份');
  const backup = readFileSync(join(activeProfile, backupName), 'utf8');
  assert.equal(JSON.parse(backup).draftAssets.length, 1);
  assert.equal(backup.includes(localKey), false);
  await current.eval(setControl('input[placeholder="https://api.example.com/v1"]', url + '/alt/v1'));
  await text(current, '保存设置', '.settings-actions');
  await waitUntil(() => current.eval('document.querySelector(".settings-status")?.textContent.includes("已保存")'), '保存其他网关');
  await current.eval('document.querySelector(".settings-modal button[aria-label=关闭]").click()');
  await checked(current, '#gateway-pass-key');
  assert.equal(requests.length, 1, '更换接收方后不重用已有 Key 发请求');

  assert.equal(
    await current.eval('Boolean(document.querySelector("link[rel=manifest]"))'),
    true
  );
  await waitUntil(
    () =>
      current.eval(
        'navigator.serviceWorker.getRegistrations().then(regs => regs.some(reg => reg.active))'
      ),
    'PWA Service Worker 注册'
  );
  current.close();

  activeProfile = join(scratch, 'vip');
  mkdirSync(activeProfile);
  current = await openPage(activeProfile, url + '/?campaign=fixture#key=' + vipKey + '&mode=enterprise');
  await waitUntil(
    () =>
      current.eval(
        'document.querySelector(".mode-control .selected")?.textContent === "企业官号"'
      ),
    'VIP 企业模式'
  );
  assert.equal(
    await current.eval('location.search + location.hash'),
    '?campaign=fixture'
  );
  assert.equal(
    await current.eval(
      `JSON.stringify(localStorage).includes(${JSON.stringify(vipKey)})`
    ),
    false
  );
  await text(current, 'Token 余额/消耗', '.topbar');
  await waitUntil(
    () =>
      current.eval(
        'document.querySelector("dialog")?.textContent.includes("sk-****1234")'
      ),
    'VIP Key 自动绑定'
  );
  current.close();
  current = await openPage(activeProfile, url);
  await waitUntil(
    () =>
      current.eval(
        'Boolean(document.querySelector(".token-trigger")) && !document.querySelector("dialog[open]")'
      ),
    '重新打开浏览器'
  );
  await text(current, 'Token 余额/消耗', '.topbar');
  await waitUntil(
    () =>
      current.eval(
        'document.querySelector("dialog")?.textContent.includes("sk-****1234")'
      ),
    '浏览器 Key 重启恢复'
  );
  console.log(
    '浏览器端引导、无网演示、真实模拟请求、脱敏用量、Word 下载、PWA 和 VIP 链接通过。'
  );
} finally {
  current?.close();
  server.close();
}

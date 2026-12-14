// V1.1 archived gateway regression: git show ae3b754:tests/web-gateway.mjs.
// V1.2 Web is static. Use a temporary profile and a same-origin loopback server only.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { clickText, launch, setControl, waitUntil } from './windows-driver.mjs';

const browser = [
  process.env.CW_BROWSER_EXE,
  join(process.env.ProgramFiles ?? 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'),
  join(
    process.env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)',
    'Microsoft/Edge/Application/msedge.exe',
  ),
].find((file) => file && existsSync(file));
if (!browser) throw new Error('请通过 CW_BROWSER_EXE 指定 Chrome 或 Edge 的路径。');
const outputDir = resolve(process.argv[2] ?? 'dist');
const scratch = mkdtempSync(join(tmpdir(), 'cw-web-test-'));
const vipKey = 'sk-fixture-vip-1234';
const requests = [];
const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
};

const server = createServer((request, response) => {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  if (pathname === '/seed') {
    response.writeHead(200, { 'Content-Type': 'text/html' });
    return response.end('<!doctype html><title>Fixture</title><body>测试库</body>');
  }
  if (pathname === '/abort.js') {
    response.writeHead(200, { 'Content-Type': 'text/javascript' });
    return response.end('(' + abortUpgrade.toString() + ')()');
  }
  if (request.method !== 'GET' || pathname.startsWith('/v1/')) requests.push(request.url);
  const file = resolve(
    outputDir,
    '.' + (['/', '/abort'].includes(pathname) ? '/index.html' : pathname),
  );
  try {
    if (!file.startsWith(outputDir + sep)) throw new Error();
    const bytes = readFileSync(file);
    response.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream' });
    response.end(
      pathname === '/abort'
        ? bytes.toString().replace('<head>', '<head><script src="/abort.js"></script>')
        : bytes,
    );
  } catch {
    response.writeHead(404);
    response.end();
  }
});

// Real Chromium IndexedDB transaction, aborted at the same version-change boundary
// as a storage error. This injection is served only on the test-specific /abort path.
function abortUpgrade() {
  const open = IDBFactory.prototype.open;
  IDBFactory.prototype.open = function (...args) {
    const request = open.apply(this, args);
    if (args[0] === 'copywriting-workbench-v1') {
      request.addEventListener('upgradeneeded', () => request.transaction.abort());
    }
    return request;
  };
}

async function seed() {
  const schema = {
    knowledgeBases: ['entityType', 'updatedAt', 'isActive'],
    sessions: ['entityMode', 'platformMode', 'updatedAt', 'kbId'],
    messages: ['sessionId', 'createdAt'],
    draftAssets: ['platform', 'entityType', 'status', 'isStarred', 'updatedAt'],
    inspirations: ['createdAt', 'isConverted'],
  };
  const updatedAt = Date.now();
  const records = {
    knowledgeBases: {
      id: 'kb-old',
      name: '旧库',
      fileName: '旧库.md',
      rawContent: '待审核',
      l1PublicContent: '',
      l2InternalContent: '',
      blockedCharCount: 0,
      entityType: 'PERSONAL',
      reviewed: false,
      dna: {},
      isActive: false,
      updatedAt,
    },
    sessions: {
      id: 'session-old',
      title: '旧会话',
      platformMode: 'MOMENTS',
      entityMode: 'PERSONAL',
      purpose: 'public',
      updatedAt,
    },
    messages: {
      id: 'msg-old',
      sessionId: 'session-old',
      role: 'user',
      content: '旧消息',
      createdAt: updatedAt,
    },
    inspirations: { id: 'idea-old', text: '旧灵感', isConverted: false, createdAt: updatedAt },
    draftAssets: {
      id: 'draft-old',
      title: '旧文稿测试',
      platform: 'MOMENTS',
      entityType: 'PERSONAL',
      status: 'DRAFT',
      isStarred: false,
      content: '旧文稿正文',
      charCount: 5,
      updatedAt,
    },
  };
  localStorage.setItem(
    'workbench_web_settings_v1',
    JSON.stringify({
      apiBaseUrl: location.origin + '/v1',
      modelName: 'test-model-local',
    }),
  );
  await new Promise((resolve, reject) => {
    const req = indexedDB.open('copywriting-workbench-v1', 10); // Dexie v1 × 10
    req.onupgradeneeded = () => {
      for (const [name, indexes] of Object.entries(schema)) {
        const store = req.result.createObjectStore(name, { keyPath: 'id' });
        indexes.forEach((index) => store.createIndex(index, index));
        store.add(records[name]);
      }
    };
    req.onsuccess = () => {
      req.result.close();
      resolve();
    };
    req.onerror = () => reject(req.error);
  });
  return records;
}

async function snapshot() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('copywriting-workbench-v1');
    request.onsuccess = () => {
      const db = request.result;
      const stores = Array.from(db.objectStoreNames);
      const tx = db.transaction(stores);
      const rows = stores.map((name) => tx.objectStore(name).getAll());
      tx.oncomplete = () =>
        resolve({
          version: db.version,
          tables: Object.fromEntries(stores.map((name, i) => [name, rows[i].result])),
        });
      tx.onabort = () => reject(tx.error);
      db.close();
    };
    request.onerror = () => reject(request.error);
  });
}

let page;
const checked = (selector) =>
  waitUntil(
    () => page.eval('Boolean(document.querySelector(' + JSON.stringify(selector) + '))'),
    selector,
  );
const read = (fn) => page.eval('(' + fn.toString() + ')()');
const click = (text, within) => page.eval(clickText(text, within));
const download = async (button, selector, extension) => {
  await click(button, selector);
  const filename = await waitUntil(
    () => readdirSync(scratch).find((name) => name.endsWith('.' + extension)),
    '下载 ' + extension,
  );
  return readFileSync(join(scratch, filename), 'utf8');
};
const verify = async (records, version) => {
  const { tables, version: actual } = await read(snapshot);
  assert.equal(actual, version);
  for (const [table, row] of Object.entries(records)) {
    assert.deepEqual(
      tables[table].filter((item) => item.id === row.id),
      [
        version === 10
          ? row
          : {
              ...row,
              workspaceId: 'local-personal',
              ...(table === 'draftAssets' ? { workId: row.id, revisionNo: 1 } : {}),
            },
      ],
    );
  }
  for (const table of [
    'kbInterviews',
    'sourceItems',
    'topicItems',
    'writingStrategies',
    'contentAnalyses',
    'creationPlans',
    'planEntries',
  ]) {
    assert.deepEqual(tables[table], version === 30 ? [] : undefined);
  }
};
try {
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const origin = 'http://127.0.0.1:' + server.address().port;
  page = await launch(browser, join(scratch, 'profile'), [
    '--headless=new',
    '--window-size=1280,820',
    '--disable-background-networking',
    '--disable-sync',
    '--no-first-run',
    '--no-default-browser-check',
    origin + '/seed',
  ]);
  await waitUntil(
    () => page.eval(`location.href === ${JSON.stringify(origin + '/seed')} && document.readyState !== 'loading'`),
    '隔离测试页面载入',
  );
  await page.downloadTo(scratch);
  const records = await read(seed);
  await page.eval('void location.replace("/abort")');
  await checked('#root > main[role=alert]');
  await verify(records, 10);
  console.log('B04 升级中止，原库与旧数据保留。');

  await page.eval('void location.replace("/?campaign=fixture#key=' + vipKey + '&mode=enterprise")');
  await checked('.topbar');
  await verify(records, 30);
  assert.equal(await page.eval('location.search + location.hash'), '?campaign=fixture');
  assert.equal(await page.eval('typeof window.electronAPI'), 'undefined');
  assert.equal(
    await page.eval('Boolean(document.querySelector("#gateway-pass-key,.token-trigger"))'),
    false,
  );
  assert.equal(await page.eval('JSON.stringify(localStorage).includes("' + vipKey + '")'), false);
  assert.equal(
    await page.eval('indexedDB.databases().then(d=>d.some(x=>x.name.includes("web-secrets")))'),
    false,
  );
  assert.equal(
    await page.eval('JSON.parse(localStorage.workbench_web_settings_v1).modelName'),
    'test-model-local',
  );
  assert.match(
    await page.eval('document.querySelector("meta[http-equiv]").content'),
    /connect-src 'self';/,
  );
  console.log('B01 升级成功，旧数据及配置保留，Web 不绑定 Key。');

  assert.equal(await page.eval('document.querySelector(".advanced-nav-toggle").getAttribute("aria-expanded")'), 'false');
  await page.eval('document.querySelector(".advanced-nav-toggle").click()');
  await click('热点发现', '.nav-rail');
  await checked('.discovery-fields');
  assert.equal(await page.eval('document.querySelector(".discovery-fields").disabled'), true);
  assert.equal(await page.eval('document.querySelectorAll(".discovery-card").length'), 0);
  await click('智能选题', '.nav-rail');
  await checked('.source-list, .creative-page textarea');
  assert.equal(
    await page.eval(
      'Array.from(document.querySelectorAll(".creative-page button")).find(b=>b.textContent.includes("生成 5 个选题"))?.disabled',
    ),
    true,
  );
  await click('文稿资产库', '.nav-rail');
  await checked('.draft-row');
  await page.eval('document.querySelector(".draft-row").click()');
  assert.match(await download('导出 Word (.doc)', '.draft-actions', 'doc'), /旧文稿正文/);
  assert.match(await download('导出 Markdown', '.draft-actions', 'md'), /旧文稿正文/);
  await page.eval('document.querySelector(".topbar button[aria-label=打开设置]").click()');
  await checked('.settings-modal');
  assert.doesNotMatch(
    await page.eval('document.querySelector(".settings-modal").textContent'),
    /最小化到托盘|充值|Token 余额/,
  );
  assert.equal(
    await page.eval('Boolean(document.querySelector(".settings-modal input[type=password]:enabled"))'),
    false,
  );
  // Only acknowledge the backup warning for this isolated, synthetic profile.
  await page.eval(
    'void (window.confirm = text => { window.backupPrompt = text; return text.includes("本地备份") && text.includes("私有访谈"); })',
  );
  const backup = await download('导出本机数据备份 JSON', '.settings-modal', 'json');
  assert.match(await page.eval('window.backupPrompt'), /完整私有访谈/);
  assert.equal(backup.includes(vipKey), false);
  assert.deepEqual(JSON.parse(backup).draftAssets, [
    {
      ...records.draftAssets,
      workspaceId: 'local-personal',
      workId: records.draftAssets.id,
      revisionNo: 1,
    },
  ]);
  await page.eval('document.querySelector(".settings-modal button[aria-label=关闭]").click()');
  assert.equal(await page.eval('Boolean(document.querySelector("link[rel=manifest]"))'), true);
  await waitUntil(
    () =>
      page.eval('navigator.serviceWorker.getRegistrations().then(regs=>regs.some(reg=>reg.active))'),
    'PWA Service Worker 注册',
  );

  await page.eval('void location.replace("/?reload=1")');
  await waitUntil(
    () => page.eval('location.search === "?reload=1" && !!document.querySelector(".topbar")'),
    '再次载入',
  );
  await verify(records, 30);
  await click('三端文案工作台', '.nav-rail');
  await checked('.composer');
  await page.eval(setControl('textarea[aria-label=创作素材]', '本地演示素材'));
  await click('生成文案', '.composer');
  await checked('.output-card');
  assert.deepEqual(requests, []);
  assert.deepEqual(
    await page.eval(
      'performance.getEntriesByType("resource").filter(x=>["fetch","xmlhttprequest"].includes(x.initiatorType)).map(x=>x.name)',
    ),
    [],
  );
  console.log('B02/B04/S05 浏览器本地预览、重复启动、旧文稿导出、PWA 和无联网检查通过。');
} catch (error) {
  if (page) await page.screenshot(resolve('.test-output/web-v12-error.png')).catch(() => {});
  throw error;
} finally {
  page?.close();
  server.close();
}

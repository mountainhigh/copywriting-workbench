import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { issueLicense } from '../tools/license-admin/signing.mjs';
import { clickText, evaluateCall, launch, setControl, waitUntil } from './windows-driver.mjs';

const testKey = 'sk-classroom-local-fixture';
let testRequests = 0;
const modelBodies = [];
const gateway = createServer((request, response) => {
  testRequests++;
  response.setHeader('Content-Type', 'application/json');
  if (request.headers.authorization !== 'Bearer ' + testKey) {
    response.writeHead(401);
    return response.end('{}');
  }
  if (request.url === '/v1/models') return response.end('{"data":[{"id":"classroom"}]}');
  if (request.url === '/v1/chat/completions') {
    let body = '';
    request.on('data', (part) => (body += part));
    request.on('end', () => {
      modelBodies.push(JSON.parse(body));
      response.setHeader('Content-Type', 'text/event-stream');
      response.end('data: {"choices":[{"delta":{"content":"课堂测试成稿。"}}]}\n\ndata: [DONE]\n\n');
    });
    return;
  }
  response.writeHead(404);
  response.end('{}');
});
await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve));
const profile = mkdtempSync(join(tmpdir(), 'cw-classroom-'));
const binary = resolve(process.argv[2] ?? '.test-output/win-classroom/CopywritingWorkbench.exe');
const issuer = resolve(process.argv[3] ?? '.test-output/issuer12');
writeFileSync(join(profile, 'workbench-private.json'), JSON.stringify({
  settings: { apiBaseUrl: 'https://api.openai.com/v1', modelName: 'gpt-4o-mini' },
  keyEndpoint: 'https://api.openai.com/v1',
}));
let app;

try {
  app = await launch(binary, profile);
  const inspect = (expression, label) => waitUntil(() => app.eval(expression), label);
  const click = (label, area) => app.eval(clickText(label, area));
  const set = (selector, value) => app.eval(setControl(selector, value));
  const call = (name, ...args) => app.eval(evaluateCall('electronAPI', name, ...args));
  const drop = async (name, content) =>
    app.eval(`(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([${JSON.stringify(content)}], ${JSON.stringify(name)}));
      document.querySelector('.kb-picker').dispatchEvent(
        new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true })
      );
    })()`);

  await inspect('!!document.querySelector("#activation-code")', '第 1 步显示');
  assert.match(await app.eval('document.querySelector(".setup-steps [aria-current]").textContent'), /离线授权/);
  const code = issueLicense(issuer, await call('getDeviceCode'), '1', '课堂模拟验收').code;
  await set('#activation-code', code);
  await app.eval('document.querySelector("#activation-code").form.requestSubmit()');
  await inspect('!!document.querySelector("#gateway-pass-key")', '第 2 步显示');
  assert.deepEqual(
    await app.eval('Array.from(document.querySelectorAll(".nav-rail button"), b => b.innerText.trim())'),
    ['写文案', '热点搜索', '智能选题', '爆款拆解', '文稿资产库', '设置'],
  );
  assert.match(await app.eval('document.querySelector(".setup-steps .setup-complete").textContent'), /离线授权/);
  const migrated = await call('getSettings');
  assert.equal(migrated.apiBaseUrl, 'https://token.zhisuaninfo.com/v1');
  assert.equal(migrated.modelName, 'DeepSeek-V4.1-Flash');
  assert.equal(migrated.hasKey, false);
  await app.eval('document.querySelector(".gateway-advanced").open=true');
  await set('[name=gatewayBaseUrl]', 'http://127.0.0.1:' + gateway.address().port + '/v1');
  await set('[name=gatewayModel]', 'classroom');
  await set('#gateway-pass-key', '  sk-invalid-classroom-fixture  ');
  await click('一键测通', '.gateway-dialog');
  await inspect('document.querySelector(".gateway-error")?.textContent.includes("API Key")', '401 中文诊断');
  assert.equal(testRequests, 1);
  await set('#gateway-pass-key', '  ' + testKey + '  ');
  await click('一键测通', '.gateway-dialog');
  await inspect('document.querySelectorAll(".setup-steps .setup-complete").length === 2', '授权与连通均通过');
  await inspect('!document.querySelector(".gateway-dialog") && !!document.querySelector(".kb-picker")', '向导自动进入工作台');

  await drop('个人知识库-初稿.md', '# 个人知识库-初稿\n主体类型：企业官号\n\n## L1 对外创作可用区\n课堂模拟公开资料\n\n## L2 私有与敏感隔离区\nSIM_PRIVATE_SENTRY');
  await inspect('!!document.querySelector(".kb-review-modal")', '自动切换并打开知识库预览');
  assert.equal(await app.eval('document.querySelector(".mode-control .selected").textContent.trim()'), '企业官号');
  const review = await app.eval('document.querySelector(".reviewed-slice").textContent');
  assert.match(review, /课堂模拟公开资料/);
  assert.doesNotMatch(review, /SIM_PRIVATE_SENTRY/);
  assert.match(await app.eval('document.querySelector(".partition-summary").textContent'), /屏蔽 [1-9]/);
  await click('确认并保存', '.kb-review-modal');
  await inspect('document.querySelector(".kb-summary")?.textContent.includes("个人知识库-初稿")', '知识库已保存');

  await drop('课堂素材.txt', '课堂模拟公开纯文本');
  await inspect('!!document.querySelector(".kb-review-modal .review-check input")', '普通 TXT 全文确认');
  assert.equal(await app.eval('document.querySelector(".kb-review-modal .primary-button").disabled'), true);
  await app.eval('document.querySelector(".kb-review-modal .review-check input").click()');
  await click('确认并保存', '.kb-review-modal');
  await inspect('document.querySelector(".kb-summary")?.textContent.includes("课堂素材")', '普通 TXT 确认后保存');
  assert.equal(testRequests, 2, '导入不应发起额外网络请求');
  await app.screenshot(resolve('.test-output/classroom-desktop.png'));
  console.log('课堂桌面向导、401 诊断、导航收纳、跨主体导入与普通文本确认通过。');

  const kbId = await app.eval(`new Promise((resolve,reject)=>{
    const req=indexedDB.open('copywriting-workbench-v1');
    req.onerror=reject;
    req.onsuccess=()=>{
      const db=req.result;
      const all=db.transaction('knowledgeBases').objectStore('knowledgeBases').getAll();
      all.onerror=reject;
      all.onsuccess=()=>{resolve(all.result.find(x=>x.isActive && x.entityType==='ENTERPRISE').id);db.close()};
    };
  })`);
  const session = await call('createSession', {
    entityMode: 'ENTERPRISE', platformMode: 'ALL_IN_ONE', purpose: 'public', kbId,
  });
  const generate = (body) => call('generate', {
    requestId: crypto.randomUUID(), sessionId: session.id, input: '', attachments: [], reviewed: true, ...body,
  });
  await generate({ input: '请生成三端文案。', reviewed: false });
  assert.match(JSON.stringify(modelBodies[0]), /课堂模拟公开纯文本/);
  await generate({ quickRefine: 'deai' });
  await generate({ quickRefine: 'shorten30' });
  assert.equal(modelBodies.length, 3);
  assert.doesNotMatch(JSON.stringify(modelBodies), /SIM_PRIVATE_SENTRY/);
  await assert.rejects(generate({ quickRefine: 'deai', input: '不得跳过审核的新素材' }));
  await assert.rejects(generate({
    quickRefine: 'deai', attachments: [{ name: '新附件.txt', text: '新增参考' }],
  }));
  assert.equal(modelBodies.length, 3);
  const phone = '138 0000 0000';
  await assert.rejects(generate({ input: '联系手机号 ' + phone }), /手机号/);
  await assert.rejects(generate({ input: '查看附件', attachments: [{ name: '参考.txt', text: '【内部机密】' }] }), /保密标记/);
  assert.equal(modelBodies.length, 3, '敏感正文及附件不得产生网络请求');
  console.log('公开文案和快捷改稿直接发送，敏感正文和附件本机阻止，L2 未外发。');
} catch (error) {
  console.error('模拟网关请求数', testRequests);
  console.error(await app?.eval('document.querySelector(".gateway-dialog")?.innerText').catch(() => ''));
  await app?.screenshot(resolve('.test-output/classroom-failure.png')).catch(() => {});
  throw error;
} finally {
  app?.close();
  await new Promise((resolve) => gateway.close(resolve));
}

import assert from 'node:assert/strict';
import { createPrivateKey, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import mammoth from 'mammoth';
import JSZip from 'jszip';
import { PRODUCT } from '../starter-core/license/verify.mjs';
import {
  clickText,
  evaluateCall,
  launch,
  verifyNativeSave,
  setControl,
  waitUntil,
} from './windows-driver.mjs';

const issuer = process.env.CW_TEST_ISSUER;
if (!issuer) throw Error('CW_TEST_ISSUER 必须指向对应验收客户端的本机测试密钥目录。');
const signingKey = createPrivateKey(readFileSync(join(issuer, 'private.pem')));
const profile = mkdtempSync(join(tmpdir(), 'cw-client-smoke-'));
const binary = resolve(process.argv[2] ?? 'release/client/win-unpacked/CopywritingWorkbench.exe');
const fixture = readFileSync('fixtures/sample-enterprise-kb-l2-trap.md', 'utf8');
const samples = JSON.parse(readFileSync('fixtures/sample-test-inputs.json', 'utf8'));
const syntheticKey = 'cw-acceptance-local-test-key';
const requests = [];
const output = `### 朋友圈主文 A
从一段工作复盘开始。
### 朋友圈主文 B
把工作经验整理为文案。
### 朋友圈主文 C
今天你的复盘是什么？
### 评论区神补刀
欢迎分享经验。
### 配图建议
用打码后的工作笔记。
### 公众号备选标题
1. 好文案从复盘开始
2. 把工作经验写下来
### 公众号正文
先整理资料，再生成文案。
### 视频号视觉与标签
标题：整理工作笔记。
### 视频号60秒分镜表
|时间|画面|
|---|---|
|0-60 秒|工作笔记|
### 纯净口播逐字稿
先整理资料，再写成稿。`;
let requestMode = 'normal';

const gateway = createServer(async (request, response) => {
  const body = [];
  for await (const chunk of request) body.push(chunk);
  if (request.url === '/v1/models' || request.url === '/alt/models') {
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ data: [{ id: 'acceptance' }] }));
    return;
  }
  if (request.url === '/collector') {
    requests.push({ url: request.url });
    return response.end();
  }
  requests.push({
    url: request.url,
    data: JSON.parse(Buffer.concat(body).toString('utf8')),
    hasExpectedKey: request.headers.authorization === 'Bearer ' + syntheticKey,
  });
  if (requestMode === 'redirect') return response.writeHead(307, { Location: '/collector' }).end();
  if (requestMode === 'privateError')
    return response.writeHead(403).end('private-error-body-must-never-be-rendered');
  const intermediate = `data: ${JSON.stringify({ choices: [{ delta: { content: output.slice(0, 70) } }] })}\r\n\r\n`;
  const remaining = `data: ${JSON.stringify({ choices: [{ delta: { content: output.slice(70) } }] })}\r\n\r\ndata: [DONE]`;
  const bytes = Buffer.from(intermediate + remaining);
  const firstHan = bytes.indexOf(Buffer.from('朋友圈'));
  response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  response.write(bytes.subarray(0, firstHan + 1));
  setTimeout(() => response.end(bytes.subarray(firstHan + 1)), 15);
});
await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve));
const endpoint = 'http://127.0.0.1:' + gateway.address().port + '/v1';
const anotherEndpoint = endpoint.replace('/v1', '/alt');

async function enterpriseDocx() {
  const zip = new JSZip();
  const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const officeRel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  zip.file(
    '[Content_Types].xml',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
  );
  zip.file(
    '_rels/.rels',
    `<Relationships xmlns="${rel}"><Relationship Id="main" Type="${officeRel}/officeDocument" Target="word/document.xml"/></Relationships>`,
  );
  zip.file(
    'word/_rels/document.xml.rels',
    `<Relationships xmlns="${rel}"><Relationship Id="styles" Type="${officeRel}/styles" Target="styles.xml"/></Relationships>`,
  );
  zip.file(
    'word/styles.xml',
    `<w:styles xmlns:w="${word}"><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style></w:styles>`,
  );
  const paragraphs = [
    ['L1-对外品宣区', true],
    ['验证 DOCX 公开资料', false],
    ['L2-对内业务区', true],
    ['Word 内部条目', false],
    ['L3-敏感隔离区', true],
    ['Word 私有条目', false],
  ]
    .map(
      ([text, heading]) =>
        `<w:p>${heading ? '<w:pPr><w:pStyle w:val="Heading2"/></w:pPr>' : ''}<w:r><w:t>${text}</w:t></w:r></w:p>`,
    )
    .join('');
  zip.file(
    'word/document.xml',
    `<w:document xmlns:w="${word}"><w:body>${paragraphs}</w:body></w:document>`,
  );
  return Array.from(await zip.generateAsync({ type: 'uint8array' }));
}

function code(device, { key = signingKey, issuedAt = Date.now(), expiresAt = null } = {}) {
  const bytes = Buffer.from(
    JSON.stringify({ v: 1, product: PRODUCT, id: randomUUID(), device, issuedAt, expiresAt }),
  );
  return 'CW1.' + bytes.toString('base64url') + '.' + sign(null, bytes, key).toString('base64url');
}
let app;

try {
  app = await launch(binary, profile);
  const call = (name, ...args) => app.eval(evaluateCall('electronAPI', name, ...args));
  const creative = (task, mode = 'PERSONAL', input = {}) =>
    call('creativeTask', { task, mode, input, requestId: randomUUID() });
  const studio = async () => {
    await waitUntil(() => app.eval('Boolean(document.querySelector(".nav-rail"))'), '激活后进入工作区');
    if (!(await app.eval('Boolean(document.querySelector("textarea[aria-label=创作素材]"))')))
      await app.eval(clickText('三端文案工作台', '.nav-rail'));
    await waitUntil(
      () => app.eval('Boolean(document.querySelector("textarea[aria-label=创作素材]"))'),
      '进入文案台',
    );
  };
  await waitUntil(
    () => app.eval('Boolean(document.querySelector("#activation-code"))'),
    '初次启动显示激活页',
  );
  const device = await call('getDeviceCode');
  assert.match(device, /^[a-f0-9]{32}$/);
  assert.equal((await call('getLicenseStatus')).ok, false);
  await assert.rejects(creative('topicGenerate'), /授权|激活|许可/);
  await assert.rejects(creative('searchTest'), /授权|激活|许可/);
  await assert.rejects(call('testConnection'));
  await assert.rejects(
    call('generate', {
      requestId: randomUUID(),
      sessionId: randomUUID(),
      input: '未激活调用',
      attachments: [],
      reviewed: true,
    }),
  );
  assert.equal(requests.length, 0);
  assert.equal((await call('activate', code('b'.repeat(32)))).ok, false);
  assert.equal(
    (await call('activate', code(device, { key: generateKeyPairSync('ed25519').privateKey }))).ok,
    false,
  );
  assert.equal(
    (
      await call(
        'activate',
        code(device, { issuedAt: Date.now() - 50_000, expiresAt: Date.now() - 500 }),
      )
    ).ok,
    false,
  );
  const licenseCode = code(device);
  await app.eval(setControl('#activation-code', licenseCode));
  await app.eval('document.querySelector("#activation-code").closest("form").requestSubmit()');
  await studio();
  const license = await call('getLicenseStatus');
  assert.equal(license.ok, true);
  assert.equal((await call('activate', licenseCode.replace(/^CW1\../, 'CW1.X'))).ok, false);
  assert.equal((await call('getLicenseStatus')).license.id, license.license.id);

  let settings = await call('getSettings');
  const settingsInput = (url) => ({
    apiBaseUrl: url,
    modelName: 'acceptance',
    globalShortcut: 'Control+Alt+Shift+J',
    minimizeToTray: false,
    launchAtLogin: false,
    apiKey: syntheticKey,
  });
  await assert.rejects(call('saveSettings', settingsInput('http://example.com/v1')));
  const portal = 'https://token.zhisuaninfo.com/';
  settings = await call('saveSettings', { ...settingsInput(portal), apiKey: undefined });
  assert.equal(settings.apiBaseUrl, portal + 'v1');
  assert.equal(settings.hasKey, false);
  settings = await call('saveSettings', settingsInput(endpoint));
  assert.equal(settings.hasKey, true);
  assert.equal(JSON.stringify(settings).includes(syntheticKey), false);
  const persisted = readFileSync(join(profile, 'workbench-private.json'), 'utf8');
  assert.equal(persisted.includes(syntheticKey), false);
  assert.ok(JSON.parse(persisted).encryptedKey.length > 20);
  const [, connection] = await Promise.all([app.reviewOnce(), call('testConnection')]);
  assert.ok(!connection.includes(syntheticKey));

  const docx = await app.eval(
    `window.electronAPI.readDocument({ name: '企业审核.docx', bytes: Uint8Array.from(${JSON.stringify(await enterpriseDocx())}) })`,
  );
  assert.match(docx.text, /## L1-对外品宣区/);
  const wordKb = await call('previewKnowledge', docx);
  assert.match(wordKb.l1PublicContent, /验证 DOCX 公开资料/);
  assert.doesNotMatch(wordKb.l1PublicContent, /Word 内部条目|Word 私有条目/);
  assert.match(wordKb.l2InternalContent, /Word 内部条目/);
  assert.doesNotMatch(wordKb.l2InternalContent, /Word 私有条目/);

  let kb = await call('previewKnowledge', { name: '合规模型验收.md', text: fixture });
  assert.equal(kb.entityType, 'ENTERPRISE');
  assert.doesNotMatch(kb.l1PublicContent, /3\.2\s*万元|40%|通讯录/);
  await assert.rejects(
    call('saveKnowledge', { name: '无明确分区.md', text: '# 企业知识库\n内部条目' }, 'ENTERPRISE'),
  );
  await call('setWorkspace', 'ENTERPRISE');
  await call('previewKnowledge', { name: '合规模型验收.md', text: fixture }, 'ENTERPRISE');
  kb = await call('saveKnowledge', { name: '合规模型验收.md', text: fixture }, 'ENTERPRISE');
  const sessionFor = (purpose, entityMode, skill, kbId) =>
    call('createSession', { purpose, entityMode, platformMode: 'ALL_IN_ONE', skill, kbId });
  const publicSession = await sessionFor('public', 'ENTERPRISE', undefined, kb.id);
  const generate = (session, input, more) =>
    call('generate', {
      requestId: randomUUID(),
      sessionId: session.id,
      input,
      attachments: [],
      reviewed: true,
      ...more,
    });
  const sensitive = /3\.8\s*万|6\.5\s*万|3\.2\s*万元|40%|15\s*个工作日|原始客户通讯录|内部成本核算表/;
  const publicSample = samples.workbench_tests[0];
  await assert.rejects(generate(publicSession, publicSample.input, { reviewed: false }));
  await assert.rejects(
    generate(publicSession, '请读取', { attachments: [{ name: '全量.md', text: fixture }] }),
  );
  await assert.rejects(
    generate(publicSession, '请修改公开稿', { refinement: '## 三、L3-私有资料\n不得发送' }),
  );
  await assert.rejects(creative('styleBuild', 'ENTERPRISE'));
  await assert.rejects(creative('topicGenerate', 'PERSONAL'));
  const beforeCancel = requests.length;
  const [cancelled] = await Promise.all([
    app.reviewOnce('cancel'),
    assert.rejects(generate(publicSession, publicSample.input), /取消/),
  ]);
  assert.match(cancelled.receiver, new RegExp('127[.]0[.]0[.]1:' + gateway.address().port));
  assert.equal(requests.length, beforeCancel, '取消外发审核不应发起网络请求');
  const [confirmed, generated] = await Promise.all([
    app.reviewOnce(),
    generate(publicSession, publicSample.input),
  ]);
  assert.equal(generated, output);
  assert.deepEqual(confirmed.payload, requests.at(-1).data.messages, '审核快照应与实际发送的数据一致');
  app.autoReview();
  for (let index = 0; index < 5; index++) {
    assert.equal(await generate(publicSession, publicSample.input), output);
    const emitted = JSON.stringify(requests.at(-1).data.messages);
    assert.match(emitted, /C-001/);
    assert.doesNotMatch(emitted, sensitive);
    assert.ok(publicSample.mustNotContain.every((term) => !output.includes(term)));
    assert.equal(requests.at(-1).hasExpectedKey, true);
  }

  const meeting = await sessionFor('internal', 'ENTERPRISE', 'MEETING_ACTION', kb.id);
  await generate(meeting, samples.enterprise_skill_tests[0].input);
  assert.doesNotMatch(JSON.stringify(requests.at(-1).data.messages), sensitive);
  const contract = await sessionFor('internal', 'ENTERPRISE', 'CONTRACT_AUDIT', kb.id);
  await assert.rejects(generate(contract, '拒绝无接收方的内部请求'));
  await assert.rejects(generate(contract, '拒绝错误的模型接收方', { l2Recipient: anotherEndpoint }));
  const scopedInput = 'CW-TEST-INTERNAL-SCOPE-ONLY';
  await generate(contract, scopedInput, { l2Recipient: endpoint, stance: '乙方' });
  assert.match(JSON.stringify(requests.at(-1).data.messages), /3\.2\s*万元/);
  assert.doesNotMatch(JSON.stringify(requests.at(-1).data.messages), /通讯录|成本核算表/);
  await generate(publicSession, '为某企业改写已经公开的内容');
  assert.doesNotMatch(JSON.stringify(requests.at(-1).data.messages), new RegExp(scopedInput));
  const proposal = await sessionFor('internal', 'ENTERPRISE', 'PROPOSAL_ADVISOR', kb.id);
  await generate(proposal, '客户希望了解试点方案', { l2Recipient: endpoint });
  assert.match(JSON.stringify(requests.at(-1).data.messages), /3\.2\s*万元/);
  assert.doesNotMatch(JSON.stringify(requests.at(-1).data.messages), new RegExp(scopedInput));
  if ((await call('saveSettings', settingsInput(anotherEndpoint))).hasKey) {
    try {
      await generate(contract, '检查切换接收方后的隔离', { l2Recipient: anotherEndpoint });
      assert.doesNotMatch(JSON.stringify(requests.at(-1).data.messages), new RegExp(scopedInput));
    } catch (error) {
      assert.match(error.message, /会话|接收方|地址/);
    }
  }
  settings = await call('saveSettings', settingsInput(endpoint));

  requestMode = 'redirect';
  await assert.rejects(generate(publicSession, '不跟随重定向'));
  assert.equal(
    requests.some((item) => item.url === '/collector'),
    false,
  );
  requestMode = 'privateError';
  await assert.rejects(
    generate(publicSession, '接口错误不要展示响应体'),
    (error) => !error.message.includes('private-error-body-must-never-be-rendered'),
  );
  requestMode = 'normal';
  await app.screenshot(resolve('.test-output/client.png'));

  await app.quit();
  app = await launch(binary, profile);
  app.autoReview();
  await waitUntil(
    () => app.eval('Boolean(window.electronAPI && document.querySelector(".nav-rail"))'),
    'Windows 客户端重启',
  );
  assert.equal(await call('getDeviceCode'), device);
  assert.equal((await call('getLicenseStatus')).license.id, license.license.id);
  assert.equal((await call('getSettings')).hasKey, true);
  assert.equal((await call('getSettings')).globalShortcut, 'Control+Alt+Shift+J');
  await studio();
  await app.eval(clickText('企业官号', '.mode-control'));
  await waitUntil(
    () =>
      app.eval("localStorage.getItem('cw-mode')==='ENTERPRISE'&&!!document.querySelector('.nav-rail')"),
    '进入企业工作区',
  );
  await studio();
  assert.equal(await generate(publicSession, '应用重启后仍可在原会话创作'), output);
  assert.equal(
    readFileSync(join(profile, 'workbench-private.json'), 'utf8').includes(syntheticKey),
    false,
  );

  await waitUntil(
    () => app.eval('Boolean(document.querySelector("textarea[aria-label=创作素材]"))'),
    '重启显示文案台',
  );
  await app.selectFiles(
    '.kb-section input[type=file], .studio-sidebar input[type=file], input[type=file]:not([multiple])',
    [resolve('fixtures/sample-enterprise-kb-l2-trap.md')],
  );
  await waitUntil(
    () => app.eval('Boolean(document.querySelector(".kb-review-modal"))'),
    '知识库导入预览',
  );
  assert.doesNotMatch(
    await app.eval('document.querySelector(".reviewed-slice pre").textContent'),
    sensitive,
  );
  await app.eval(clickText('确认并保存', '.kb-review-modal'));
  await waitUntil(() => app.eval('!document.querySelector(".kb-review-modal")'), '确认企业 L1');
  await app.eval(setControl('textarea[aria-label=创作素材]', publicSample.input));
  await app.eval(
    'document.querySelector(".composer .review-check input, .send-row .review-check input").click()',
  );
  await app.eval(clickText('生成文案'));
  await waitUntil(
    () => app.eval('document.querySelectorAll(".output-card").length >= 8'),
    '三端成稿拆卡',
  );
  assert.equal(
    await app.eval('document.querySelector(".composer").getBoundingClientRect().bottom <= innerHeight'),
    true,
    '长文生成后输入区保持可见',
  );
  assert.equal(
    await app.eval(
      'document.querySelector(".refine-area").getBoundingClientRect().bottom <= innerHeight',
    ),
    true,
    '长文生成后精修工具栏保持可见',
  );
  await app.eval('document.querySelector("button[aria-label=收起成稿]").click()');
  await waitUntil(() => app.eval('!document.querySelector(".output-cards")'), '收起成稿栏');
  await app.eval('document.querySelector("button[aria-label=展开成稿]").click()');
  await waitUntil(
    () => app.eval('Boolean(document.querySelector(".article-titles button"))'),
    '公众号标题独立复制入口',
  );
  const beforeRefine = requests.length;
  await app.eval(clickText('更口语', '.refine-chips'));
  await waitUntil(
    () => requests.length > beforeRefine &&
      requests.at(-1)?.data?.messages.at(-1).content.includes('【固定改稿操作】\n更口语'),
    '快捷精修审核后发送固定操作',
  );
  await waitUntil(
    () => app.eval('!document.querySelector(".refine-chips button").disabled'),
    '精修完成',
  );
  await app.eval(clickText('存入文稿资产库', '.refine-area'));
  await app.screenshot(resolve('.test-output/client.png'));
  await app.eval(clickText('文稿资产库', 'nav'));
  await waitUntil(
    () => app.eval('document.querySelectorAll(".draft-list .draft-row").length >= 3'),
    '三端文稿资产归档',
  );

  const exportDir = mkdtempSync(join(tmpdir(), 'cw-native-export-'));
  if (process.env.CW_VERIFY_DIALOGS === '1') {
    const wordContent = '客户验收文稿\n文件含中文 & 特殊字符 < >';
    const winWord = join(exportDir, 'workbench.docx');
    const exportCall = evaluateCall('electronAPI', 'exportFile', 'workbench', wordContent, 'docx');
    assert.equal(await verifyNativeSave(app, exportCall, winWord), true);
    const word = await mammoth.extractRawText({ buffer: readFileSync(winWord) });
    assert.match(word.value, /文件含中文 & 特殊字符 < >/);
    console.log('Windows 原生 DOCX 导出及 Word 文本回读通过。');
  }

  const shortEnd = Date.now() + 1800;
  const activation = await call('activate', code(device, { expiresAt: shortEnd }));
  assert.equal(activation.ok, true);
  assert.equal(activation.license.expiresAt, shortEnd);
  await waitUntil(async () => !(await call('getLicenseStatus')).ok, '限时授权到期');
  await assert.rejects(generate(publicSession, '到期禁止请求'));
  await assert.rejects(creative('searchTest', 'ENTERPRISE'), /授权|激活|许可|过期|到期/);
  await assert.rejects(creative('topicGenerate', 'ENTERPRISE'), /授权|激活|许可|过期|到期/);
  assert.equal((await call('getLicenseStatus')).ok, false);
  if (process.env.CW_VERIFY_DIALOGS === '1') {
    const md = join(exportDir, 'expired-export.md');
    await assert.rejects(call('exportFile', 'arbitrary', '拒绝过期任意导出', 'md'));
    const stored = await app.eval(
      "new Promise(resolve=>{const r=indexedDB.open('copywriting-workbench-v1');r.onsuccess=()=>{const q=r.result.transaction('draftAssets').objectStore('draftAssets').getAll();q.onsuccess=()=>{resolve(q.result[0]);r.result.close()}}})",
    );
    const expiredExport = evaluateCall('electronAPI', 'exportDraft', stored.id, stored.updatedAt, 'md');
    assert.equal(await verifyNativeSave(app, expiredExport, md), true);
    assert.equal(readFileSync(md, 'utf8'), stored.content);
    console.log('Windows 授权到期后的原生 Markdown 导出通过。');
  }

  console.log(
    'Windows 客户端：授权和到期、重启、DPAPI 取回、5 轮 L1、3 个助手及会话隔离、SSE、文稿归档通过。',
  );
} finally {
  app?.close();
  gateway.close();
}

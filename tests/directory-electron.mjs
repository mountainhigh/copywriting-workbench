/** Run explicitly with node tests/directory-electron.mjs. Synthetic user data only.
 * Use the production registerDirectory handler, BrowserWindow and Chromium IDB.
 * Stub only native picker/confirmation, activation status and private settings. */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdir, mkdtemp, writeFile, rm, rename } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
if (!process.versions.electron) {
  const { build } = await import('vite');
  await mkdir('.test-output', { recursive: true });
  const fixture = await mkdtemp(resolve('.test-output', 'directory-electron-'));
  try {
    await build({
      configFile: false,
      publicDir: false,
      logLevel: 'error',
      build: {
        outDir: fixture,
        emptyOutDir: false,
        target: 'node22',
        minify: false,
        lib: {
          entry: resolve('electron/directory.ts'),
          formats: ['cjs'],
          fileName: () => 'directory.cjs',
        },
        rollupOptions: { external: (id) => id === 'electron' || id.startsWith('node:') },
      },
    });
    await writeFile(join(fixture, 'host.html'), '<meta charset="utf-8"><main id="app"></main>');
    await writeFile(
      join(fixture, 'bridge.cjs'),
      "const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('electronAPI',{directory:q=>ipcRenderer.invoke('directory:action',q)})",
    );
    await writeFile(
      join(fixture, 'ui.tsx'),
      "import React from 'react';import {createRoot} from 'react-dom/client';import {DirectoryPanel} from '../../src/components/DirectoryPanel';createRoot(document.querySelector('main')).render(<DirectoryPanel onChange={()=>{}}/>);",
    );
    await build({
      configFile: false,
      publicDir: false,
      logLevel: 'error',
      resolve: { alias: { 'lucide-react': require.resolve('lucide-react') } },
      esbuild: { jsx: 'automatic' },
      define: { 'process.env.NODE_ENV': '"production"' },
      build: {
        outDir: fixture,
        emptyOutDir: false,
        minify: false,
        lib: {
          entry: join(fixture, 'ui.tsx'),
          formats: ['iife'],
          name: 'DirectoryUI',
          fileName: () => 'ui.js',
        },
      },
    });
    const exe = require('electron');
    const env = { ...process.env, CW_TEST_DIRECTORY: fixture };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(
      exe,
      [
        fileURLToPath(import.meta.url),
        '--user-data-dir=' + join(fixture, 'profile'),
        '--disable-background-networking',
      ],
      { env, windowsHide: true, stdio: 'inherit', timeout: 90000 },
    );
    const code = await new Promise((resolve, reject) => {
      child.on('exit', resolve);
      child.on('error', reject);
    });
    assert.equal(code, 0);
  } finally {
    await rm(fixture, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
  }
} else {
  const { app, BrowserWindow, dialog, ipcMain } = require('electron');
  app.disableHardwareAcceleration();
  const base = process.env.CW_TEST_DIRECTORY;
  assert.ok(base && base.startsWith(resolve('.test-output', 'directory-electron-')));
  app.setPath('userData', join(base, 'profile'));
  async function suite() {
    await app.whenReady();
    console.log('Electron ready');
    const { registerDirectory } = require(join(base, 'directory.cjs'));
    const win = new BrowserWindow({
      show: false,
      width: 1250,
      height: 820,
      webPreferences: {
        backgroundThrottling: false,
        preload: join(base, 'bridge.cjs'),
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true,
      },
    });
    const wc = win.webContents;
    let attempted = 0;
    wc.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, cb) => {
      attempted++;
      cb({ cancel: true });
    });
    console.log('loading test page');
    await win.loadFile(join(base, 'host.html'));
    console.log('creating storage');
    const js = (code) => wc.executeJavaScript(code);
    await js(
      '(' +
        function setup() {
          return new Promise((resolve, reject) => {
            const db = indexedDB.open('copywriting-workbench-v1', 30);
            db.onupgradeneeded = () => {
              for (const name of [
                'topicItems',
                'draftAssets',
                'projectMaterials',
                'operationReceipts',
                'importBatches',
              ]) {
                const store = db.result.createObjectStore(name, { keyPath: 'id' });
                store.createIndex('workspaceId', 'workspaceId');
                if (name === 'projectMaterials')
                  store.createIndex('[workspaceId+originKey]', ['workspaceId', 'originKey'], {
                    unique: true,
                  });
              }
            };
            db.onerror = () => reject(Error('test db'));
            db.onsuccess = () => {
              window.readTest = (table) =>
                new Promise((ok) => {
                  const q = db.result.transaction(table).objectStore(table).getAll();
                  q.onsuccess = () => ok(q.result);
                });
              window.editTest = (topic) =>
                new Promise((ok) => {
                  const tx = db.result.transaction('topicItems', 'readwrite');
                  tx.objectStore('topicItems').put(topic);
                  tx.oncomplete = () => ok(true);
                });
              resolve(true);
            };
          });
        }.toString() +
        ')()',
    );
    console.log('creating fixture');
    const dir = join(base, 'source');
    await mkdir(dir);
    let picker = dir;
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picker] });
    dialog.showMessageBox = async () => ({ response: 1 });
    let invoke,
      epoch = 'first',
      workspaceId = 'A',
      deny = false,
      interrupt = false,
      saves = 0;
    const bindings = {};
    registerDirectory({
      window: () => win,
      license: async () => {
        if (deny) throw Error('unlicensed');
      },
      handle(channel, fn) {
        assert.equal(channel, 'directory:action');
        invoke = (q) => fn({}, { ...q, requestId: randomUUID() });
        ipcMain.handle(channel, (_, q) => invoke(q));
      },
      bindings: () => bindings,
      currentScope: () => ({ workspaceId, entityMode: 'PERSONAL', epoch }),
      saveBinding: async (ws, b) => {
        saves++;
        if (interrupt && !b?.pending) {
          interrupt = false;
          throw Error('中断');
        }
        if (b) bindings[ws] = structuredClone(b);
        else delete bindings[ws];
      },
    });
    const ids = Array.from({ length: 100 }, (_, i) => String(i + 1).padStart(3, '0'));
    const md =
      '|编号|标题|角度|\n|---|---|---|\n' +
      ids.map((no) => '|' + no + '|项目' + no + '|资料|\n').join('');
    await writeFile(join(dir, 'a.md'), md);
    await writeFile(
      join(dir, 'b.md'),
      '|编号|标题|进度|\n|---|---|---|\n' +
        ids.map((no) => '|' + no + '|项目' + no + '|草稿|\n').join(''),
    );
    for (let i = 0; i < 28; i++) await writeFile(join(dir, 'r' + i + '.txt'), '参考内容 ' + i);
    const preview = (scan, setId = scan.sourceSetId, docs = {}) =>
      invoke({
        action: 'preview',
        handle: scan.handle,
        setId,
        files: scan.files.map((f) => ({
          id: f.id,
          docId: f.docId || docs[f.label],
          maps: f.mapping || [{ kind: f.label.endsWith('.md') ? 'AUTO' : 'REFERENCE' }],
        })),
      });
    const commit = (p) => ({
      action: 'commit',
      previewId: p.id,
      digest: p.digest,
      opId: randomUUID(),
      skip: [],
      resolutions: {},
    });
    const pick = () => invoke({ action: 'pick' }),
      refresh = () => invoke({ action: 'refresh' }),
      status = () => invoke({ action: 'status' });
    const topics = () => js("readTest('topicItems')");
    console.log('invoking handler');
    const start = performance.now();
    let scan = await pick(),
      p = await preview(scan);
    console.log(
      'I04 first preview, 30 files / 200 rows incl. native path checks, ms:',
      Math.round(performance.now() - start),
    );
    assert.equal(p.counts.NEW, 128);
    assert.equal(p.rows.length, 20);
    assert.equal(JSON.stringify(scan).includes(dir), false);
    await assert.rejects(invoke({ action: 'inspect', handle: scan.handle, id: '../x' }));
    await assert.rejects(invoke({ ...commit(p), root: dir }));
    const old = commit(p);
    p = await preview(scan);
    await assert.rejects(invoke(old));
    assert.equal((await topics()).length, 0);
    const request = commit(p);
    interrupt = true;
    await assert.rejects(invoke(request), /中断/);
    assert.ok(bindings.A.pending);
    assert.equal((await topics()).length, 100);
    await status();
    assert.ok(!bindings.A.pending);
    assert.equal((await invoke(request)).NEW, 128);
    await assert.rejects(invoke({ ...request, digest: 'different' }));
    const prior = saves;
    p = await preview(await refresh());
    assert.equal((await invoke(commit(p))).SAME, 128);
    assert.equal(saves, prior);
    const read = await topics();
    assert.equal(read.length, 100);
    assert.ok(read.every((t) => t.sourceProgress && t.kind === 'IMPORTED'));
    p = await preview(await refresh());
    await js('editTest(' + JSON.stringify({ ...read[0], angle: '本地修订' }) + ')');
    await assert.rejects(invoke(commit(p)));
    assert.equal((await topics()).find((t) => t.id === read[0].id).angle, '本地修订');
    p = await preview(await refresh());
    await writeFile(join(dir, 'r0.txt'), '修改后');
    await assert.rejects(invoke(commit(p)));
    scan = await refresh();
    epoch = 'second';
    await assert.rejects(preview(scan));
    workspaceId = 'B';
    epoch = 'third';
    assert.equal((await status()).sets.length, 0);
    await assert.rejects(pick());
    workspaceId = 'A';
    epoch = 'fourth';
    const b = await status();
    const detach = { action: 'detach', opId: randomUUID(), id: b.id, updatedAt: b.updatedAt };
    await invoke(detach);
    assert.ok(!bindings.A);
    assert.equal((await topics()).length, 100);
    picker = join(base, 'moved');
    await rename(dir, picker);
    const docs = Object.fromEntries(b.sets[0].docs.map((d) => [d.title, d.id]));
    p = await preview(await pick(), b.sets[0].id, docs);
    assert.equal(p.counts.NEW, undefined);
    await invoke(commit(p));
    assert.equal((await topics()).length, 100);
    assert.notEqual(bindings.A.id, b.id);
    deny = true;
    await assert.rejects(refresh(), /unlicensed/);
    deny = false;
    console.log(
      'I02, I02b, I03 scope, commit recovery, retry, stale source / DB, detach, relocate and reconnect passed',
    );
    const wait = async (condition) => {
      for (let i = 0; i < 200; i++) {
        if (await js(condition)) return;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw Error(
        'UI timeout: ' + condition + ' ' + (await js('document.body.innerText.slice(0,250)')),
      );
    };
    await js(
      "new Promise(ok=>{const script=document.createElement('script');script.src='ui.js';script.onload=()=>ok(true);document.body.append(script)})",
    );
    const click = async (text) => {
      const lookup =
        "[...document.querySelectorAll('button')].find(b=>b.innerText.trim()===" +
        JSON.stringify(text) +
        "&&!b.matches(':disabled'))";
      await wait('!!' + lookup);
      await js(lookup + '.click()');
    };
    await click('检查更新');
    await click('预览差异');
    await wait("document.querySelectorAll('.dir-diff').length===20");
    await js(
      "document.querySelector('.dir-page fieldset > div:last-of-type input[type=checkbox]').click()",
    );
    await click('导入到当前项目');
    await wait("document.body.innerText.includes('导入完成')");
    assert.equal((await topics()).length, 100);
    assert.equal(attempted, 0);
    console.log('BrowserWindow DirectoryPanel → IPC → IDB → report passed, HTTP requests:', attempted);
  }
  suite()
    .then(() => app.exit(0))
    .catch((e) => {
      console.error(e);
      app.exit(1);
    });
}

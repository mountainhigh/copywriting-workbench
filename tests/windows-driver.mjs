import { promisify } from 'node:util';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { tmpdir, platform } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

export async function waitUntil(action, label, timeout = 20_000) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await action();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await delay(180);
  }
  throw Error('等待超时 ' + label, { cause: lastError });
}

export async function getPort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

// Only run on the isolated Electron instance started by this test. Keep all
// approvals opt-in and validate the review page structure before clicking.
function reviewDriver(port) {
  let auto;
  let occupied = false;
  const seen = new Set();
  async function respond(action) {
    const res = await fetch('http://127.0.0.1:' + port + '/json/list', {
      signal: AbortSignal.timeout(1500),
    });
    const page = (await res.json()).find(
      (t) => t.type === 'page' && t.url.startsWith('data:text/html') && !seen.has(t.id),
    );
    if (!page) return;
    const child = new WebSocket(page.webSocketDebuggerUrl);
    try {
      const data = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('审核页读取超时')), 2500);
        child.addEventListener('close', () => {
          clearTimeout(timer);
          reject(Error('审核页已关闭'));
        });
        child.addEventListener('error', () => reject(Error('审核页连接失败')));
        child.addEventListener('open', () =>
          child.send(
            JSON.stringify({
              id: 1,
              method: 'Runtime.evaluate',
              params: {
                userGesture: true,
                returnByValue: true,
                expression: `(() => {
              const approve = document.getElementById('approve');
              const cancel = document.querySelector('a[href="https://cancel.invalid/"]');
              if (!document.querySelector('pre')?.textContent || !approve || !cancel) return null;
              if (!/^https:\\/\\/approve\\.invalid\\/[a-f0-9]{64}(?:\\/approved)?(?:\\?quick=1)?$/.test(approve?.href ?? '')) return null;
              const grant = document.getElementById('quick-grant');
              if (${action === 'approve-with-quick-grant' ? 'true' : 'false'}) { if (!grant) return null; grant.checked = true; }
              const data = {
                title: document.querySelector('strong').textContent,
                receiver: document.querySelector('header').firstChild.textContent.trim(),
                payload: JSON.parse(document.querySelector('pre').textContent)
              };
              setTimeout(() => ${action.startsWith('approve') ? 'approve' : 'cancel'}.click(), 20);
              return data;
            })()`,
              },
            }),
          ),
        );
        child.addEventListener('message', (event) => {
          const message = JSON.parse(event.data);
          if (message.id === 1) resolve(message.result?.result?.value);
        });
      });
      if (data) seen.add(page.id);
      return data;
    } finally {
      child.close();
    }
  }
  function stop() {
    clearInterval(auto);
    auto = undefined;
  }
  return {
    stop,
    autoReview() {
      stop();
      auto = setInterval(async () => {
        if (occupied) return;
        occupied = true;
        try {
          await respond('approve');
        } catch {
          /* A page may close or be loading between CDP calls. */
        } finally {
          occupied = false;
        }
      }, 120);
      return stop;
    },
    reviewOnce(action = 'approve') {
      if (auto || !['cancel', 'approve', 'approve-with-quick-grant'].includes(action))
        throw Error('请先关闭自动确认并指定审核操作');
      return waitUntil(() => respond(action), '外发审核弹窗');
    },
  };
}

export async function launch(executable, dataPath, extraArgs = []) {
  const port = await getPort();
  const process = spawn(
    executable,
    [
      ...extraArgs,
      '--remote-debugging-port=' + port,
      '--remote-debugging-address=127.0.0.1',
      '--user-data-dir=' + dataPath,
    ],
    { stdio: 'ignore' },
  );
  let browserPid;
  const stop = () => {
    if (platform() !== 'win32') {
      if (process.exitCode === null) process.kill();
      return;
    }
    if (browserPid && browserPid !== process.pid) {
      spawnSync('taskkill.exe', ['/T', '/F', '/PID', String(browserPid)], {
        stdio: 'ignore',
        windowsHide: true,
      });
    }
    if (process.pid && process.exitCode === null)
      spawnSync('taskkill.exe', ['/T', '/F', '/PID', String(process.pid)], {
        stdio: 'ignore',
        windowsHide: true,
      });
  };
  let socket;
  try {
    const target = await waitUntil(
      async () => {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`);
        return (await res.json()).find(
          (page) => page.type === 'page' && /^file:|^http:/.test(page.url),
        );
      },
      'Electron 页面',
      100_000,
    );
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    const netstat =
      platform() !== 'win32'
        ? ''
        : (spawnSync('netstat.exe', ['-a', '-n', '-o', '-p', 'TCP'], {
            encoding: 'utf8',
            windowsHide: true,
          }).stdout ?? '');
    browserPid = Number(
      netstat
        .split(/\r?\n/)
        .map((line) => line.trim().split(/\s+/))
        .find(
          (fields) =>
            fields[0] === 'TCP' && fields[1]?.endsWith(':' + port) && fields[2] === '0.0.0.0:0',
        )
        ?.at(-1),
    );
  } catch (error) {
    stop();
    throw error;
  }
  let sequence = 0;
  const requests = new Map();
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    const request = requests.get(message.id);
    if (!request) return;
    clearTimeout(request.timer);
    requests.delete(message.id);
    if (message.error) request.reject(Error(message.error.message));
    else request.resolve(message.result);
  });
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        requests.delete(id);
        reject(Error('CDP 超时 ' + method));
      }, 30_000);
      requests.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  const review = reviewDriver(port);
  return {
    pid: browserPid || process.pid,
    dataPath,
    autoReview: review.autoReview,
    reviewOnce: review.reviewOnce,
    async eval(expression) {
      const value = await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
        userGesture: true,
      });
      if (value.exceptionDetails)
        throw Error(value.exceptionDetails.exception?.description || value.exceptionDetails.text);
      return value.result.value;
    },
    async screenshot(path) {
      await mkdir(dirname(path), { recursive: true });
      const data = (await send('Page.captureScreenshot', { format: 'png' })).data;
      await writeFile(path, Buffer.from(data, 'base64'));
    },
    async selectFiles(selector, files) {
      const { root } = await send('DOM.getDocument');
      const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector });
      if (!nodeId) throw Error('未找到文件输入 ' + selector);
      await send('DOM.setFileInputFiles', { nodeId, files });
    },
    async downloadTo(path) {
      await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: path });
    },
    async quit() {
      review.stop();
      await send('Runtime.evaluate', { expression: 'setTimeout(() => window.close(), 50); true' });
      await waitUntil(() => process.exitCode !== null, '正常退出并写入 Chromium 加密状态');
      socket.close();
    },
    close: () => {
      review.stop();
      socket.close();
      stop();
    },
  };
}

export function evaluateCall(bridge, name, ...args) {
  return `window.${bridge}[${JSON.stringify(name)}](...${JSON.stringify(args)})`;
}

export function setControl(selector, value) {
  return `(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    if (!input) throw Error('missing element');
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set;
    setter.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    return true;
  })()`;
}

export function clickText(text, within = 'body') {
  return `(() => {
    const parent = document.querySelector(${JSON.stringify(within)});
    const button = Array.from(parent?.querySelectorAll('button') ?? []).find(node => node.textContent.trim() === ${JSON.stringify(text)});
    if (!button || button.disabled) throw Error('按钮不可用');
    button.click();
    return true;
  })()`;
}

export async function verifyNativeSave(app, exportCall, destination, backup = false) {
  console.log('Windows 保存对话框测试路径 ' + destination);
  await app.eval(`(() => {
    window.nativeSaveTest = null;
    ${exportCall}.then(
      value => { window.nativeSaveTest = { value }; },
      error => { window.nativeSaveTest = { error: String(error) }; }
    );
    return true;
  })()`);
  if (process.env.CW_AUTO_SAVE_DIALOGS === '1') {
    // Test profiles only. Never target the foreground window or use global keystrokes.
    const destinationDir = dirname(resolve(destination));
    const isolatedExport =
      dirname(destinationDir) === resolve(tmpdir()) &&
      /^cw-native-export-[a-z0-9]{6}$/i.test(destinationDir.slice(resolve(tmpdir()).length + 1));
    if (
      !app.pid ||
      (!isolatedExport && destinationDir !== resolve(app.dataPath)) ||
      dirname(resolve(app.dataPath)) !== resolve(tmpdir()) ||
      existsSync(destination)
    ) {
      throw Error('原生导出自动化仅允许测试进程在独立临时配置目录中新建文件');
    }
    const script = `
      $ErrorActionPreference='Stop'
      Add-Type -Path (Resolve-Path 'tests/SavePicker.cs').Path
      for($i=0;$i -lt 40;$i++){
        if([SavePicker]::Try([int]$env:CW_DIALOG_PID,$env:CW_DIALOG_DESTINATION,($env:CW_DIALOG_BACKUP -eq '1'))){exit 0}
        Start-Sleep -Milliseconds 150
      }
      throw 'Save dialog not found'
    `;
    await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      timeout: 25_000,
      encoding: 'utf8',
      env: {
        ...process.env,
        CW_DIALOG_PID: String(app.pid),
        CW_DIALOG_BACKUP: backup && isolatedExport ? '1' : '0',
        CW_DIALOG_DESTINATION: resolve(destination),
      },
    });
  }
  const result = await waitUntil(
    () => app.eval('window.nativeSaveTest'),
    'Windows 原生文件对话框确认',
    process.env.CW_AUTO_SAVE_DIALOGS === '1' ? 15_000 : 240_000,
  );
  if (result.error) throw Error(result.error);
  return result.value;
}

export async function switchToFullLayout(app) {
  await waitUntil(() => app.eval('!!document.querySelector(".nav-rail")'), '工作台导航');
  await app.eval('document.querySelector("button[aria-label=系统设置]").click()');
  await waitUntil(() => app.eval(clickText('切换到完整版', '.settings-modal')), '切换到完整版');
  await waitUntil(() => app.eval('!!document.querySelector(".advanced-nav-toggle")'), '完整版导航');
  await app.eval('document.querySelector(".settings-modal button[aria-label=关闭]").click()');
}

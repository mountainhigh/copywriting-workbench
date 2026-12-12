import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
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
  await new Promise(resolve => server.close(resolve));
  return port;
}

export async function launch(executable, dataPath, extraArgs = []) {
  const port = await getPort();
  const process = spawn(executable, [...extraArgs, '--remote-debugging-port=' + port, '--remote-debugging-address=127.0.0.1',
    '--user-data-dir=' + dataPath], { stdio: 'ignore' });
  let browserPid;
  const stop = () => {
    if (browserPid && browserPid !== process.pid) {
      spawnSync('taskkill.exe', ['/T', '/F', '/PID', String(browserPid)], { stdio: 'ignore', windowsHide: true });
    }
    if (process.pid && process.exitCode === null) spawnSync('taskkill.exe', ['/T', '/F', '/PID', String(process.pid)], { stdio: 'ignore', windowsHide: true });
  };
  let socket;
  try {
    const target = await waitUntil(async () => {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      return (await res.json()).find(page => page.type === 'page' && /^file:|^http:/.test(page.url));
    }, 'Electron 页面', 45_000);
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    const netstat = spawnSync('netstat.exe', ['-a', '-n', '-o', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true }).stdout ?? '';
    browserPid = Number(netstat.split(/\r?\n/).map(line => line.trim().split(/\s+/)).find(fields =>
      fields[0] === 'TCP' && fields[1]?.endsWith(':' + port) && fields[2] === '0.0.0.0:0'
    )?.at(-1));
  } catch (error) {
    stop();
    throw error;
  }
  let sequence = 0;
  const requests = new Map();
  socket.addEventListener('message', event => {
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
      const timer = setTimeout(() => { requests.delete(id); reject(Error('CDP 超时 ' + method)); }, 30_000);
      requests.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  return {
    pid: browserPid || process.pid,
    async eval(expression) {
      const value = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (value.exceptionDetails) throw Error(value.exceptionDetails.exception?.description || value.exceptionDetails.text);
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
    close: () => { socket.close(); stop(); },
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

export async function verifyNativeSave(app, exportCall, destination) {
  console.log('Windows 保存对话框测试路径 ' + destination);
  await app.eval(`(() => {
    window.nativeSaveTest = null;
    ${exportCall}.then(
      value => { window.nativeSaveTest = { value }; },
      error => { window.nativeSaveTest = { error: String(error) }; }
    );
    return true;
  })()`);
  const result = await waitUntil(() => app.eval('window.nativeSaveTest'), 'Windows 原生文件对话框确认', 240_000);
  if (result.error) throw Error(result.error);
  return result.value;
}

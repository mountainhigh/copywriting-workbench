import { BrowserWindow } from 'electron';
import { createHash } from 'node:crypto';

export const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

// No preload or executable document content. Only this child window can approve its own snapshot.
export async function review(
  parent: BrowserWindow,
  title: string,
  receiver: string,
  payload: unknown,
  signal: AbortSignal,
  options: { allowNextQuickRefine?: boolean } = {},
): Promise<boolean> {
  if (signal.aborted) throw Error('已取消');
  const local = receiver === '仅本机记录 · 不联网';
  const child = new BrowserWindow({
    parent,
    modal: true,
    show: false,
    width: 750,
    height: 660,
    minWidth: 490,
    minHeight: 400,
    autoHideMenuBar: true,
    title: local ? '本机确认' : '外发审核',
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: false,
    },
  });

  const hash = digest(payload);
  const url = 'https://approve.invalid/' + hash;
  const approvedUrl = url;
  const quickGrant = options.allowNextQuickRefine
    ? '<label class="grant"><input id="quick-grant" type="checkbox"> 允许本次会话内，仅使用「🪄 去 AI 味」「🗣️ 更口语」「✂️ 精简 30%」三种固定操作调整风格或改稿时不再重复确认（范围、资料或模型接收方变化后失效）</label>'
    : '';
  const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
  <style>*{box-sizing:border-box}body{margin:0;padding:24px;background:#f7f9fc;color:#1b365d;font:14px/1.65 "Microsoft YaHei",sans-serif;display:flex;flex-direction:column;height:100vh;gap:12px}strong{font-size:19px}header{overflow-wrap:anywhere}section{flex:1;overflow:auto}summary{cursor:pointer;padding:8px 0}article{white-space:pre-wrap;overflow-wrap:anywhere;background:white;border:1px solid #dee6ef;border-radius:10px;padding:14px}pre{margin:0;padding:18px;flex:1;overflow:auto;border:1px solid #dee6ef;border-radius:10px;background:white;white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.7 "Microsoft YaHei"}footer{display:flex;align-items:center;gap:12px;flex-wrap:wrap}small{color:#526682;flex:1}.grant{display:flex;align-items:center;gap:8px;width:100%;color:#344b68}.grant input{width:16px;height:16px}a{padding:9px 17px;background:white;color:#1b365d;text-decoration:none;border-radius:7px}a:last-child{color:white;background:#1b365d}</style>
  <strong>确认外发</strong><header><br>${local ? '请核对当前项目和所选内容。确认后仅保存到本机。' : '下方为本次请求内容。请检查引用、历史与敏感信息。'}</header>
  <section><article></article><details><summary>${local ? '核对全部内容' : '核对完整请求内容（含系统任务与历史）'}</summary><pre></pre></details></section><footer><small>本次有效 5 分钟 · ${hash.slice(0, 10)}</small>${quickGrant}<a href="https://cancel.invalid/">取消</a><a id="approve" href="${approvedUrl}">${local ? '确认保存' : '确认发送'}</a></footer>`;
  child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  return new Promise<boolean>((resolve, reject) => {
    let accepted = false;
    let quickRefineAllowed = false;
    let readingChoice = false;
    const close = () => {
      if (!child.isDestroyed()) child.destroy();
    };
    const timer = setTimeout(close, 300000);
    signal.addEventListener('abort', close, { once: true });
    child.once('closed', () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', close);
      if (accepted && !signal.aborted) resolve(quickRefineAllowed);
      else reject(Error('已取消或确认超时，请重新审核'));
    });
    child.webContents.on('will-navigate', (e, target) => {
      e.preventDefault();
      if (target !== approvedUrl) {
        close();
        return;
      }
      if (readingChoice) return;
      readingChoice = true;
      void child.webContents
        .executeJavaScript("document.getElementById('quick-grant')?.checked === true")
        .then((checked) => {
          accepted = true;
          quickRefineAllowed = Boolean(options.allowNextQuickRefine && checked);
          close();
        })
        .catch(close);
    });
    child
      .loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
      .then(async () => {
        if (child.isDestroyed()) return;
        // Keep user data out of navigated URLs. Set only text nodes in the isolated review document.
        const last = Array.isArray(payload) ? payload.at(-1)?.content : undefined;
        let summary = last ?? JSON.stringify(payload, null, 2);
        try {
          summary = JSON.stringify(JSON.parse(summary), null, 2);
        } catch {
          /* plain text */
        }
        if (Array.isArray(payload)) {
          const system = String(payload[0]?.content ?? '');
          const marker = system.indexOf('【已挂载知识库');
          if (marker >= 0) summary += '\n\n' + system.slice(marker);
          if (payload.length > 2)
            summary =
              '同时发送 ' + (payload.length - 2) + ' 条历史消息，请展开完整请求核对。\n\n' + summary;
        }
        await child.webContents.executeJavaScript(
          "document.querySelector('article').textContent=" +
            JSON.stringify(summary) +
            ';' +
            "document.querySelector('strong').textContent=" +
            JSON.stringify((local ? '本机确认 · ' : '确认外发 · ') + title) +
            ";document.querySelector('header').prepend(" +
            JSON.stringify(local ? receiver : '接收方　' + receiver) +
            ");document.querySelector('pre').textContent=" +
            JSON.stringify(JSON.stringify(payload, null, 2)) +
            ';void 0',
        );
        if (!child.isDestroyed()) child.show();
      })
      .catch(close);
  });
}

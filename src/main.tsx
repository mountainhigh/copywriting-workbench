import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles.css';
import { db } from './db/database';
import { defaultId, enterScope } from './core/project';

const root = ReactDOM.createRoot(document.getElementById('root')!);
db.on('blocked', () =>
  root.render(
    <main role="alert" style={{ padding: 40 }}>
      资料库升级正在等待，请关闭其他工作台标签页。
    </main>,
  ),
);
async function start() {
  const api = window.electronAPI;
  await api?.bootstrap('begin');
  await db.open();
  await api?.bootstrap('complete');
  const mode = localStorage.getItem('cw-mode') === 'ENTERPRISE' ? 'ENTERPRISE' : 'PERSONAL';
  const id = mode === 'PERSONAL' && api ? localStorage.getItem('cw-personal-project') : null;
  const projects = await api?.projects({ action: 'list' });
  const target = projects?.find((x) => x.id === id && x.entityMode === mode)?.id ?? defaultId(mode);
  const scope = await api?.setWorkspace(mode, target);
  enterScope(scope || { entityMode: mode, workspaceId: target, epoch: 'web' });
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
void start().catch(() =>
  root.render(
    <main role="alert" style={{ padding: 40 }}>
      <h2>无法打开或升级本机资料库</h2>
      <p>请关闭其他版本，检查磁盘空间和读写权限后重试。程序不会清空原库。</p>
      <button onClick={() => location.reload()}>重新打开</button>
    </main>,
  ),
);

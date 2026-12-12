import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles.css';

import { db } from './db/database';
const root = ReactDOM.createRoot(document.getElementById('root')!);
void db
  .open()
  .then(() =>
    root.render(
      <React.StrictMode>
        <App />
      </React.StrictMode>,
    ),
  )
  .catch(() =>
    root.render(
      <main role="alert" style={{ padding: 40 }}>
        <h2>无法打开或升级本机资料库</h2>
        <p>请关闭其他版本，检查磁盘空间和读写权限后重试。程序不会清空原库。</p>
        <button onClick={() => location.reload()}>重新打开</button>
      </main>,
    ),
  );

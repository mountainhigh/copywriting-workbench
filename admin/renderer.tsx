import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Check, Clipboard, Download, FileKey2, FolderOpen, KeyRound, Search, ShieldCheck } from 'lucide-react';
import type { IssuedRecord, IssuerState } from './bridge';
import './style.css';

const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
const messageOf = (error: unknown) => error instanceof Error
  ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
  : '操作失败，请重试。';

function expiry(record: IssuedRecord) {
  if (record.expiresAt === null) return '永久';
  return date.format(record.expiresAt);
}

function App() {
  const [state, setState] = useState<IssuerState>();
  const [device, setDevice] = useState('');
  const [term, setTerm] = useState('');
  const [days, setDays] = useState('');
  const [note, setNote] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [issued, setIssued] = useState<IssuedRecord>();
  const [copied, setCopied] = useState('');
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void window.adminAPI.status().then(setState).catch(error => setFeedback({ text: messageOf(error), error: true }));
  }, []);

  const filtered = (state?.records ?? []).filter(record => {
    const query = search.trim().toLowerCase();
    const matches = !query || [record.device, record.id, record.note ?? ''].some(value => value.toLowerCase().includes(query));
    const expired = record.expiresAt !== null && record.expiresAt <= Date.now();
    return matches && (status === 'all' || (status === 'active' && !expired) || (status === 'expired' && expired));
  });

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setFeedback(undefined);
    try {
      await action();
    } catch (error) {
      setFeedback({ text: messageOf(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string, id: string) {
    try {
      await window.adminAPI.copy(text);
      setCopied(id);
      window.setTimeout(() => setCopied(current => current === id ? '' : current), 1600);
    } catch (error) {
      setFeedback({ text: messageOf(error), error: true });
    }
  }

  return <>
    <header className="top">
      <span className="mark"><FileKey2 size={22} /></span>
      <div><h1>文案工作台 · 授权管理</h1><p>离线签发设备授权</p></div>
    </header>
    <main>
      <section className="issuer" aria-label="签发密钥">
        <div className="issuer-icon"><ShieldCheck size={23} /></div>
        <div className="issuer-info">
          <strong>{state?.publicKey ? '签发密钥已就绪' : '选择签发密钥'}</strong>
          <span className="path" title={state?.directory}>{state?.directory ?? '正在读取密钥目录…'}</span>
          {state?.fingerprint && <span className="fingerprint">公钥指纹 <code>{state.fingerprint}</code></span>}
        </div>
        {state?.publicKey && <button type="button" onClick={() => void copy(state.publicKey, 'public-key')}>
          {copied === 'public-key' ? <Check size={15} /> : <Clipboard size={15} />} 复制公钥路径
        </button>}
        <button type="button" disabled={!state || busy} onClick={() => void run(async () => { setState(await window.adminAPI.selectDirectory()); setIssued(undefined); })}><FolderOpen size={16} /> 选择目录</button>
        {state && !state.publicKey && <button type="button" disabled={busy} onClick={() => void run(async () => {
          if (window.confirm('在当前目录创建新的发码密钥？客户端需使用对应公钥构建。')) {
            setState(await window.adminAPI.createKeys());
            setFeedback({ text: '新密钥已创建。将公钥用于客户端构建。' });
          }
        })}><KeyRound size={15} /> 创建新密钥</button>}
      </section>
      {(state?.error || feedback) && <div role={state?.error || feedback?.error ? 'alert' : 'status'} className={state?.error || feedback?.error ? 'flash error' : 'flash'}>{feedback?.text ?? state?.error}</div>}
      <div className="workspace">
        <section className="panel issue">
          <div className="section-head"><h2>生成激活码</h2></div>
          <form onSubmit={event => {
            event.preventDefault();
            void run(async () => {
              const record = await window.adminAPI.issue(device, term === 'permanent' ? 'permanent' : days, note);
              setIssued(record);
              setState(await window.adminAPI.status());
              setFeedback({ text: '激活码已生成，授权记录已保存。' });
            });
          }}>
            <label>设备码<input aria-label="设备码" required className="mono" value={device} onChange={event => setDevice(event.target.value)} placeholder="粘贴客户端复制的设备码" maxLength={34} pattern="[ ]*[0-9a-fA-F]{32}[ ]*" /></label>
            <label>授权期限<select aria-label="授权期限" required value={term} onChange={event => setTerm(event.target.value)}>
              <option value="">选择授权期限</option><option value="permanent">永久</option><option value="limited">指定天数</option>
            </select></label>
            {term === 'limited' && <label>有效天数<input type="number" min="1" max="3650" required value={days} onChange={event => setDays(event.target.value)} placeholder="1–3650 天" /></label>}
            <label>客户备注 <span className="optional">选填</span><input value={note} maxLength={240} onChange={event => setNote(event.target.value)} placeholder="姓名、团队或订单编号" /></label>
            <button type="submit" className="primary" disabled={!state?.publicKey || busy}><KeyRound size={16} /> 生成激活码</button>
          </form>
          {issued?.code && <div className="receipt">
            <div><strong>激活码</strong><small>到期时间 {expiry(issued)}</small>
              <button type="button" onClick={() => void copy(issued.code ?? '', issued.id)}>{copied === issued.id ? <Check size={15} /> : <Clipboard size={15} />}{copied === issued.id ? '已复制' : '复制激活码'}</button>
            </div>
            <textarea readOnly aria-label="激活码" className="mono" value={issued.code} />
          </div>}
        </section>
        <section className="panel history">
          <div className="section-head"><h2>授权记录</h2><button type="button" disabled={!filtered.length || busy} onClick={() => void run(async () => {
            if (await window.adminAPI.exportRecords(filtered.map(record => record.id))) setFeedback({ text: '已导出筛选后的授权记录。' });
          })}><Download size={16} /> 导出 CSV</button></div>
          <div className="filters">
            <label className="query"><Search size={16} /><input aria-label="查询授权记录" value={search} onChange={event => setSearch(event.target.value)} placeholder="查找设备码、授权 ID 或备注" /></label>
            <select aria-label="筛选授权记录" value={status} onChange={event => setStatus(event.target.value)}><option value="all">全部状态</option><option value="active">有效</option><option value="expired">已到期</option></select>
          </div>
          <div className="records" aria-live="polite">
            {filtered.length === 0
              ? <p className="empty">{state?.records.length ? '没有匹配的授权记录。' : '首条授权签发后会显示在这里。'}</p>
              : <table><thead><tr><th>设备与备注</th><th>签发 / 到期</th><th>激活码</th></tr></thead><tbody>
                {filtered.map(record => <tr key={record.id}>
                  <td><strong>{record.note || '未填写备注'}</strong><code title={record.id}>{record.device}</code></td>
                  <td>{date.format(record.issuedAt)}<span className={record.expiresAt !== null && record.expiresAt <= Date.now() ? 'expired' : ''}>{expiry(record)}</span></td>
                  <td>{record.code ? <button type="button" title="复制激活码" aria-label={'复制激活码 ' + record.device} onClick={() => void copy(record.code ?? '', record.id)}>{copied === record.id ? <Check size={16} /> : <Clipboard size={16} />}</button> : '—'}</td>
                </tr>)}
              </tbody></table>}
          </div>
          <footer>{filtered.length} 条记录</footer>
        </section>
      </div>
    </main>
  </>;
}

createRoot(document.getElementById('root')!).render(<App />);

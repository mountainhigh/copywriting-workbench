import { useEffect, useRef, useState } from 'react';
import { FolderOpen, RefreshCw, ShieldCheck } from 'lucide-react';
import type {
  DirectoryRequest,
  DirectoryStatus,
  FileInfo,
  Mapping,
  MappingKind,
  PreviewPage,
  Scan,
  Selection,
} from '../types/directory';
import { classifications, normalizeText } from '../core/directory';
import { assertCurrent, currentScope, registerLeaveGuard } from '../core/project';
import './DirectoryPanel.css';

const labels: Record<string, string> = {
  NEW: '新增',
  UPDATE: '更新',
  CONFLICT: '冲突',
  CANDIDATE: '待审候选',
  RESTORE: '恢复',
  MISSING: '缺失',
  SAME: '相同',
  INVALID: '待核对',
  SKIP: '跳过',
  DETACH: '解除关联',
};
const fields: Record<string, string> = {
  externalNo: '编号',
  title: '标题',
  angle: '切入点',
  columns: '原始列',
  progress: '进度表',
  text: '正文',
  metadata: '元数据',
  attachments: '附属区',
  mixed: '混合附件',
  year: '时间',
  event: '事件',
  reference: '出处',
  people: '人物',
  sourceStatus: '来源状态',
};
const columnNames = {
  keyColumn: '编号列',
  titleColumn: '标题列',
  angleColumn: '切入点列',
  eventColumn: '事件列',
  statusColumn: '状态列',
  statusValues: '可用状态（逗号分隔）',
};
const splitNames = {
  keyDelimiter: '编号和时间（首个）',
  titleDelimiter: '标题和人物（首个）',
  peopleDelimiter: '多个人物',
  eventDelimiter: '事件和出处（末个）',
};
const summary = (counts: Record<string, number>) =>
  Object.entries(counts)
    .map(([key, count]) => (labels[key] || key) + ' ' + count)
    .join('　');
const date = (value: number) => new Date(value).toLocaleString();
type Commit = Extract<DirectoryRequest, { action: 'commit' }>;
type Decisions = NonNullable<Commit['candidates']>;
const initial = (file: FileInfo): Selection => ({
  id: file.id,
  docId: file.docId,
  maps: file.mapping?.length ? file.mapping : [{ kind: file.navigation ? 'REFERENCE' : 'AUTO' }],
});

function MapEditor({
  value: m,
  update,
  navigation,
}: {
  value: Mapping;
  update: (m: Mapping) => void;
  navigation: boolean;
}) {
  const table = ['TOPIC', 'PROGRESS', 'AUTO'].includes(m.kind);
  function input(key: keyof Mapping, label: string, numeric = false) {
    return (
      <label key={key}>
        {label}
        <input
          type={numeric ? 'number' : 'text'}
          min={numeric ? 1 : undefined}
          maxLength={500}
          value={String(m[key] ?? '')}
          onChange={(e) =>
            update({
              ...m,
              [key]: e.target.value ? (numeric ? Number(e.target.value) : e.target.value) : undefined,
            })
          }
        />
      </label>
    );
  }
  return (
    <div className="dir-map">
      <label>
        资料类别
        <select
          value={m.kind}
          onChange={(e) =>
            update({
              kind: e.target.value as MappingKind,
              start: m.start,
              end: m.end,
              series: m.series,
              dataset: m.dataset,
            })
          }
        >
          {Object.entries(classifications)
            .filter(([k]) => !navigation || ['REFERENCE', 'IGNORE'].includes(k))
            .map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
        </select>
      </label>
      {m.kind !== 'IGNORE' && (
        <>
          <div className="split">
            {input('start', '起始行', true)}
            {input('end', '结束行', true)}
          </div>
          <div className="split">
            {input('dataset', '数据集')}
            {input('series', '系列')}
          </div>
          {table ? (
            <details>
              <summary>指定列名和拆分方式</summary>
              <p className="muted">留空自动识别。明细和进度使用同一数据集、系列与编号。</p>
              <div className="split">
                {Object.entries(columnNames).map(([k, v]) => input(k as keyof Mapping, v))}
              </div>
              <strong>分隔符</strong>
              <div className="split">
                {Object.entries(splitNames).map(([k, v]) => input(k as keyof Mapping, v))}
              </div>
              <label>
                粗体标题
                <select
                  value={String(m.boldTitle)}
                  onChange={(e) =>
                    update({
                      ...m,
                      boldTitle: e.target.value === 'undefined' ? undefined : e.target.value === 'true',
                    })
                  }
                >
                  <option value="undefined">自动识别</option>
                  <option value="true">提取首个粗体段</option>
                  <option value="false">不提取</option>
                </select>
              </label>
            </details>
          ) : (
            <>
              {input('title', '标题（留空按首行标题或文件名）')}
              {input('number', '稳定编号（可选，可保留前导零）')}
              <label>
                <input
                  type="checkbox"
                  checked={!!m.metadata}
                  onChange={(e) => update({ ...m, metadata: e.target.checked })}
                />{' '}
                首行为元数据
              </label>
              {input('attachmentHeading', '首个附属区标题（不含 #）')}
              {m.attachmentHeading && (
                <label>
                  <input
                    type="checkbox"
                    checked={!!m.mixed}
                    onChange={(e) => update({ ...m, mixed: e.target.checked })}
                  />{' '}
                  混合附件，原样保留
                </label>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

export function DirectoryPanel({ onChange }: { onChange: () => void }) {
  const scope = currentScope();
  return window.electronAPI && scope.entityMode === 'PERSONAL' ? (
    <DirectoryWizard key={scope.epoch} onChange={onChange} />
  ) : null;
}
function DirectoryWizard({ onChange }: { onChange: () => void }) {
  const scope = currentScope();
  const [status, setStatus] = useState<DirectoryStatus>();
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [error, setError] = useState('');
  const [progress, setProgress] = useState({ progress: '', locked: false });
  const [scan, setScan] = useState<Scan>(),
    [setId, chooseSet] = useState('');
  const [files, setFiles] = useState<Record<string, Selection>>({}),
    [focus, setFocus] = useState('');
  const [source, setSource] = useState<{ id: string; text: string; digest: string }>();
  const [page, setPage] = useState<PreviewPage>(),
    [filter, setFilter] = useState(''),
    [offset, setOffset] = useState(0);
  const [skip, setSkip] = useState<string[]>([]),
    [choices, setChoices] = useState<Commit['resolutions']>({});
  const [decisions, setDecisions] = useState<Decisions>({});
  const [confirm, setConfirm] = useState(false),
    [query, setQuery] = useState('');
  const ref = useRef(false);
  const selected = Object.values(files),
    active = files[focus];
  const file = scan?.files.find((x) => x.id === focus);
  const previous = status?.sets.find((s) => s.id === setId);
  const visible = scan?.files.filter((f) => f.label.toLowerCase().includes(query.toLowerCase())) || [];
  const api = async (q: DirectoryRequest) => {
    assertCurrent(scope);
    const result = await window.electronAPI!.directory(q);
    assertCurrent(scope);
    return result;
  };
  function run(task: () => Promise<void>) {
    if (ref.current) return;
    ref.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    void task()
      .catch((e) => setError((e as Error).message.split('Error: ').pop()!))
      .finally(() => {
        setBusy(false);
        ref.current = false;
        setProgress({ progress: '', locked: false });
      });
  }
  const load = async () => setStatus(await api({ action: 'status' }));
  useEffect(() => {
    const timer = setTimeout(() => run(load), 0);
    const remove = registerLeaveGuard(() => !ref.current);
    return () => {
      clearTimeout(timer);
      remove();
      if (currentScope().epoch === scope.epoch) void api({ action: 'cancel' }).catch(() => {});
    };
  }, []);
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(
      () =>
        void api({ action: 'progress' })
          .then(setProgress)
          .catch(() => {}),
      400,
    );
    return () => clearInterval(timer);
  }, [busy]);
  const reset = () => {
    setScan(undefined);
    setFiles({});
    setFocus('');
    setPage(undefined);
    setSource(undefined);
    chooseSet('');
    setQuery('');
    setSkip([]);
    setChoices({});
    setDecisions({});
    setConfirm(false);
  };
  function start() {
    run(async () => {
      reset();
      const next: Scan | null = await api({ action: status?.id ? 'refresh' : 'pick' });
      if (!next) return;
      setScan(next);
      chooseSet(next.sourceSetId || '');
      const known = next.files.filter((f) => f.docId && f.mapping?.length);
      setFiles(Object.fromEntries(known.map((f) => [f.id, initial(f)])));
      setFocus(known[0]?.id || '');
    });
  }
  function inspect() {
    run(async () => {
      const result = await api({ action: 'inspect', handle: scan!.handle, id: focus });
      setSource({ ...result, id: focus });
    });
  }
  function preview() {
    run(async () => {
      const result = await api({
        action: 'preview',
        handle: scan!.handle,
        setId: setId || undefined,
        files: selected,
      });
      setPage(result);
      setOffset(0);
      setFilter('');
      setChoices({});
      setDecisions({});
      setSkip([]);
      setConfirm(false);
    });
  }
  function go(start: number, group: string) {
    run(async () => {
      setPage(await api({ action: 'page', previewId: page!.id, offset: start, filter: group }));
      setOffset(start);
      setFilter(group);
      setConfirm(false);
    });
  }
  function commit() {
    run(async () => {
      const result = await api({
        action: 'commit',
        previewId: page!.id,
        digest: page!.digest,
        opId: crypto.randomUUID(),
        skip,
        resolutions: choices,
        candidates: decisions,
      });
      reset();
      await load();
      onChange();
      setMessage('导入完成　' + summary(result) + '。可在上方「审核材料与创作规则」继续。');
    });
  }
  function pick(items: FileInfo[], include: boolean) {
    const next = { ...files };
    for (const f of items)
      if (include) next[f.id] ??= initial(f);
      else delete next[f.id];
    setFiles(next);
    setFocus(include ? items[0]?.id || '' : next[focus] ? focus : Object.keys(next)[0] || '');
  }
  function setActive(patch: Partial<Selection>) {
    setFiles({ ...files, [focus]: { ...active, ...patch } });
  }
  const unresolved = !!previous && selected.some((f) => !f.docId && f.docId !== '');
  const heading = page ? '核对导入内容' : scan ? '选择与分类' : '项目来源';
  return (
    <div className="creative-page dir-page">
      <div className="cw-wrap stack">
        <div className="row cw-between">
          <h1>{heading}</h1>
          {busy ? (
            <div className="row" role="status">
              {progress.progress || '处理中…'}
              {!progress.locked && (
                <button
                  className="secondary"
                  onClick={() =>
                    void api({ action: 'cancel' })
                      .then(reset)
                      .catch(() => {})
                  }
                >
                  取消
                </button>
              )}
            </div>
          ) : (
            scan && (
              <button
                className="secondary"
                onClick={() =>
                  run(async () => {
                    await api({ action: 'cancel' });
                    reset();
                  })
                }
              >
                退出本次导入
              </button>
            )
          )}
        </div>
        {error && (
          <div role="alert" className="row">
            {error}
            <button
              className="secondary"
              onClick={() =>
                run(async () => {
                  reset();
                  await load();
                })
              }
            >
              刷新状态
            </button>
          </div>
        )}
        {message && (
          <p role="status" className="dir-success">
            {message}
          </p>
        )}
        <fieldset className="stack" disabled={busy}>
          {!scan && status && (
            <>
              <section className="panel stack">
                <div className="row">
                  <FolderOpen size={20} />
                  <h2>{status.name || '关联本地目录'}</h2>
                </div>
                <p>
                  {status.name
                    ? '手动检查变更，保留原文件和已导入的本机副本。'
                    : '从本机文件夹中选择需要的 Markdown 或 TXT，核对后导入当前项目。'}
                </p>
                {status.updatedAt && <p className="muted">上次快照　{date(status.updatedAt)}</p>}
                <div className="row">
                  <button className="primary" onClick={start}>
                    {status.id ? (
                      <>
                        <RefreshCw size={15} />
                        检查更新
                      </>
                    ) : (
                      '关联本地目录'
                    )}
                  </button>
                  {status.id && (
                    <button
                      className="secondary"
                      onClick={() =>
                        run(async () => {
                          if (
                            await api({
                              action: 'detach',
                              id: status.id!,
                              updatedAt: status.updatedAt!,
                              opId: crypto.randomUUID(),
                            })
                          ) {
                            reset();
                            await load();
                            onChange();
                            setMessage('已解除关联，保留本机资料和文稿。');
                          }
                        })
                      }
                    >
                      解除关联
                    </button>
                  )}
                </div>
                <div className="row muted">
                  <ShieldCheck size={16} />{' '}
                  只读、离线处理。不会执行文件内容、调用模型或自动授予引用许可。
                </div>
              </section>
              <section className="panel stack">
                <h2>导入记录</h2>
                {!status.batches.length && <p className="muted">暂无记录</p>}
                {status.batches.map((b, i) => (
                  <div className="row cw-between" key={i}>
                    <small>{date(b.createdAt)}</small>
                    {summary(b.counts)}
                  </div>
                ))}
              </section>
            </>
          )}
          {scan && !page && (
            <>
              <div className="panel stack">
                <div className="row cw-between">
                  <h2>
                    {scan.name} · {scan.files.length} 个可选文件
                  </h2>
                  <small>仅解析勾选内容，UTF-8，单文件 ≤ 4 MiB，合计 ≤ 32 MiB</small>
                </div>
                {!scan.sourceSetId && !!status?.sets.length && (
                  <label>
                    来源身份
                    <select
                      value={setId}
                      onChange={(e) => {
                        chooseSet(e.target.value);
                        setFiles({});
                        setFocus('');
                        setSource(undefined);
                      }}
                    >
                      <option value="">作为新来源</option>
                      {status.sets.map((s) => (
                        <option key={s.id} value={s.id}>
                          恢复旧来源 · {date(s.updatedAt)} · {s.docs[0]?.title} 等 {s.docs.length}{' '}
                          份文档
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {!!scan.skipped.length && (
                  <details>
                    <summary>已跳过 {scan.skipped.length} 项</summary>
                    <div className="dir-limited">
                      {scan.skipped.map((v, i) => (
                        <p key={i} className="muted">
                          {v}
                        </p>
                      ))}
                    </div>
                  </details>
                )}
                {!!scan.missing.length && (
                  <p className="muted">
                    旧文件未定位　{scan.missing.map((m) => m.title).join('、')}
                    。若文件改名，请选择新文件并确认旧文档身份。
                  </p>
                )}
                {!scan.complete && <p role="alert">扫描范围不完整，本次不标记缺失。</p>}
              </div>
              <div className="dir-grid">
                <section className="panel stack">
                  <input
                    type="search"
                    aria-label="筛选文件"
                    placeholder="筛选文件或子目录"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  <div className="row">
                    <button
                      className="secondary"
                      onClick={() =>
                        pick(
                          visible.filter((f) => !f.navigation),
                          true,
                        )
                      }
                    >
                      勾选筛选结果
                    </button>
                    <button className="secondary" onClick={() => pick(visible, false)}>
                      清除
                    </button>
                  </div>
                  <div className="dir-limited">
                    {visible.map((f) => (
                      <div key={f.id} className={f.id === focus ? 'dir-item active' : 'dir-item'}>
                        <input
                          type="checkbox"
                          aria-label={'选择 ' + f.label}
                          checked={!!files[f.id]}
                          onChange={(e) => pick([f], e.target.checked)}
                        />
                        <button onClick={() => (files[f.id] ? setFocus(f.id) : pick([f], true))}>
                          {f.label}
                          <small>
                            {Math.ceil(f.size / 1024)} KiB ·{' '}
                            {f.navigation
                              ? '导航参考'
                              : files[f.id]
                                ? classifications[files[f.id].maps[0].kind]
                                : '未选择'}
                          </small>
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
                <section className="panel stack">
                  {active && file ? (
                    <>
                      <div className="row cw-between">
                        <h3>{file.label}</h3>
                        <button className="secondary" onClick={inspect}>
                          查看原文与摘要
                        </button>
                      </div>
                      {source?.id === focus ? (
                        <>
                          <small>SHA-256　{source.digest}</small>
                          <pre className="dir-raw">
                            {normalizeText(source.text)
                              .split('\n')
                              .map((x, i) => i + 1 + '　' + x)
                              .join('\n')}
                          </pre>
                        </>
                      ) : (
                        <small>查看带行号的纯文本，核对章节和表头。</small>
                      )}
                    </>
                  ) : (
                    <p className="muted">从左侧选择文件，查看原文并指定分类。</p>
                  )}
                </section>
                <section className="panel stack dir-limited">
                  <h3>分类与字段映射</h3>
                  {active && file && (
                    <>
                      {previous && (
                        <label>
                          确认来源文档
                          <select
                            value={active.docId ?? '?'}
                            onChange={(e) => {
                              const old = previous.docs.find((x) => x.id === e.target.value);
                              setActive({
                                docId: e.target.value,
                                maps: old?.mapping.length ? old.mapping : active.maps,
                              });
                            }}
                          >
                            <option disabled value="?">
                              请选择来源
                            </option>
                            <option value="">新文档</option>
                            {previous.docs.map((d) => (
                              <option key={d.id} value={d.id}>
                                {source?.id === focus && source.digest === d.hash ? '摘要相同 · ' : ''}
                                {d.title} · {d.hash.slice(0, 8)}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      {active.maps.map((m, i) => (
                        <div className="dir-section" key={i}>
                          <div className="row cw-between">
                            <strong>范围 {i + 1}</strong>
                            {active.maps.length > 1 && (
                              <button
                                className="secondary"
                                onClick={() =>
                                  setActive({ maps: active.maps.filter((_, n) => n !== i) })
                                }
                              >
                                移除此段
                              </button>
                            )}
                          </div>
                          <MapEditor
                            value={m}
                            navigation={file.navigation}
                            update={(v) =>
                              setActive({ maps: active.maps.map((x, n) => (i === n ? v : x)) })
                            }
                          />
                        </div>
                      ))}
                      <button
                        className="secondary"
                        onClick={() => setActive({ maps: [...active.maps, { kind: 'REFERENCE' }] })}
                      >
                        ＋ 添加章节或表格
                      </button>
                      {selected.length > 1 && (
                        <button
                          className="secondary"
                          onClick={() =>
                            setFiles(
                              Object.fromEntries(
                                selected.map((f) => [
                                  f.id,
                                  scan.files.find((x) => x.id === f.id)?.navigation
                                    ? f
                                    : { ...f, maps: active.maps },
                                ]),
                              ),
                            )
                          }
                        >
                          应用到所有已选普通文件
                        </button>
                      )}
                    </>
                  )}
                </section>
              </div>
              <div className="row cw-between">
                <p className="muted">
                  已选 {selected.length} 份 ·{' '}
                  {(
                    selected.reduce(
                      (n, f) => n + (scan.files.find((x) => x.id === f.id)?.size || 0),
                      0,
                    ) / 1048576
                  ).toFixed(2)}{' '}
                  MiB　{unresolved ? '请先确认来源文档' : ''}
                </p>
                <button
                  className="primary"
                  disabled={unresolved || (!selected.length && !scan.missing.length)}
                  onClick={preview}
                >
                  预览差异
                </button>
              </div>
            </>
          )}
          {page && (
            <>
              <div className="panel stack">
                <div className="row cw-between">
                  <h2>{scan?.name}</h2>
                  <button className="secondary" onClick={() => setPage(undefined)}>
                    返回修正映射
                  </button>
                </div>
                <div className="row">
                  <button className={!filter ? 'primary' : 'secondary'} onClick={() => go(0, '')}>
                    全部
                  </button>
                  {Object.entries(page.counts).map(([k, n]) => (
                    <button
                      key={k}
                      className={filter === k ? 'primary' : 'secondary'}
                      onClick={() => go(0, k)}
                    >
                      {labels[k]} {n}
                    </button>
                  ))}
                </div>
                <p className="muted">
                  只保存在本项目。勾选要导入或更新的行，展开可逐字段核对。待核对的行自动跳过。范围缩小或解析异常时不推断删除。
                </p>
                {page.rows.map((r) => {
                  const included = !skip.includes(r.id) && r.status !== 'INVALID';
                  const decision = decisions[r.id];
                  return (
                    <article className="dir-diff" key={r.id}>
                      <label>
                        <input
                          type="checkbox"
                          checked={included}
                          disabled={r.status === 'INVALID'}
                          onChange={() => {
                            setSkip(included ? [...skip, r.id] : skip.filter((x) => x !== r.id));
                            setConfirm(false);
                          }}
                        />
                        <b>
                          {labels[r.status]} ·{' '}
                          {r.kind === 'DOCUMENT' ? '文件' : classifications[r.kind]}
                        </b>
                        　{r.incoming.externalNo} {r.title}
                      </label>
                      <div>
                        <small>
                          {r.file} · 第 {r.line} 行 {r.restricted ? ' · 仅本地，禁止引用' : ''}
                        </small>
                      </div>
                      {r.message && <p className="muted">{r.message}</p>}
                      {r.status !== 'INVALID' && (
                        <details open={r.status === 'CONFLICT' || r.status === 'CANDIDATE'}>
                          <summary>核对字段和原值</summary>
                          {[
                            ...new Set([
                              ...Object.keys(r.old),
                              ...Object.keys(r.local),
                              ...Object.keys(r.incoming),
                            ]),
                          ].map((k) => (
                            <div className="dir-field" key={k}>
                              <strong>
                                {fields[k] || k} {r.changes.includes(k) ? ' · 变化' : ''}
                              </strong>
                              {r.status !== 'NEW' && (
                                <>
                                  <small>上次来源</small>
                                  <pre>{r.old[k] ?? '—'}</pre>
                                  <small>本地</small>
                                  <pre>{r.local[k] ?? '—'}</pre>
                                </>
                              )}
                              <small>本次来源</small>
                              <pre>{r.incoming[k] ?? '—'}</pre>
                              {r.conflicts.includes(k) && (
                                <label>
                                  冲突处理
                                  <select
                                    value={choices[r.id]?.[k] || ''}
                                    onChange={(e) => {
                                      setChoices({
                                        ...choices,
                                        [r.id]: {
                                          ...choices[r.id],
                                          [k]: e.target.value as 'LOCAL' | 'SOURCE',
                                        },
                                      });
                                      setConfirm(false);
                                    }}
                                  >
                                    <option value="">请选择</option>
                                    <option value="LOCAL">保留本地</option>
                                    <option value="SOURCE">采用源值</option>
                                  </select>
                                </label>
                              )}
                            </div>
                          ))}
                          {r.status === 'CANDIDATE' && (
                            <div className="stack">
                              <label>
                                来源复核（不改动已存文稿）
                                <select
                                  value={decision?.choice || ''}
                                  onChange={(e) => {
                                    const copy = { ...decisions };
                                    if (!e.target.value) delete copy[r.id];
                                    else
                                      copy[r.id] = {
                                        choice: e.target.value as 'LOCAL' | 'SOURCE',
                                        reason: '',
                                      };
                                    setDecisions(copy);
                                    setConfirm(false);
                                  }}
                                >
                                  <option value="">仅保存待审候选</option>
                                  <option value="LOCAL">继续沿用旧版</option>
                                  <option value="SOURCE">接受新材料版本</option>
                                </select>
                              </label>
                              {decision && (
                                <input
                                  placeholder="请填写复核理由"
                                  maxLength={300}
                                  value={decision.reason}
                                  onChange={(e) =>
                                    setDecisions({
                                      ...decisions,
                                      [r.id]: { ...decision, reason: e.target.value },
                                    })
                                  }
                                />
                              )}
                            </div>
                          )}
                        </details>
                      )}
                    </article>
                  );
                })}
                {!page.total && <p>未找到可导入内容，请核对分类和映射。</p>}
                {page.total > 20 && (
                  <div className="row">
                    <button
                      className="secondary"
                      disabled={!offset}
                      onClick={() => go(offset - 20, filter)}
                    >
                      上一页
                    </button>
                    第 {offset / 20 + 1} / {Math.ceil(page.total / 20)} 页
                    <button
                      className="secondary"
                      disabled={offset + 20 >= page.total}
                      onClick={() => go(offset + 20, filter)}
                    >
                      下一页
                    </button>
                  </div>
                )}
              </div>
              <div className="panel stack">
                <p>
                  当前项目 · 已选{' '}
                  {Object.values(page.counts).reduce((a, b) => a + b, 0) -
                    (page.counts.INVALID || 0) -
                    skip.length}{' '}
                  项，主动跳过 {skip.length} 项，待核对 {page.counts.INVALID || 0} 项。
                </p>
                <label>
                  <input
                    type="checkbox"
                    checked={confirm}
                    onChange={(e) => setConfirm(e.target.checked)}
                  />{' '}
                  已核对文档身份、字段和正文范围。导入变更后，项目资料需重新审核才能外发。
                </label>
                <div className="row">
                  <button disabled={!confirm} className="primary" onClick={commit}>
                    导入到当前项目
                  </button>
                </div>
              </div>
            </>
          )}
        </fieldset>
      </div>
    </div>
  );
}

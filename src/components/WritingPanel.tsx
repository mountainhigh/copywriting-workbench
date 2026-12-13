import { useEffect, useRef, useState } from 'react';
import { currentScope, assertCurrent, registerLeaveGuard } from '../core/project';
import {
  basicTemplate,
  emptyWriting,
  duration,
  lengthOf,
  spoken,
  grade,
  applicable,
} from '../core/writing';
import {
  platforms,
  outputs,
  claimTypes,
  type Claim,
  type Work,
  type Snapshot,
  type Working,
  type Opening,
  type Report,
  type Template,
} from '../types/writing';
import { WritingPolicy, Options, toggle, type Call } from './WritingPolicy';
import './Writing.css';

const tabs = { edit: '按项目创作', policy: '档案、规则与授权', works: '作品与发布' };
type Props = {
  interviews?: import('../core/interview').InterviewRecord[];
  onChange: () => void;
  topicId?: string;
  planId?: string;
  initialTab?: keyof typeof tabs;
};
type Patch = (x: Partial<Working>) => void;

function Openings({
  w,
  t,
  patch,
  model,
  verified,
}: {
  w: Working;
  t: Template;
  patch: Patch;
  model: (task: string) => void;
  verified: boolean;
}) {
  const options = t.opening;
  function blank(): Opening {
    return {
      text: '',
      mechanism: '',
      risk: '',
      bridge: '',
      scores: options.rubric?.dimensions.map((d) => ({ id: d.id, score: 0, reason: '' })) ?? [],
    };
  }
  function start(supplied: boolean) {
    if (w.openings.length && !confirm('替换当前开篇候选？正文保持不变。')) return;
    patch({
      supplied,
      chosen: -1,
      openings: Array.from({ length: supplied ? 1 : options.candidates }, (_, i) => ({
        ...blank(),
        mechanism: supplied ? '自定' : (options.requiredMechanisms[i] ?? ''),
      })),
    });
  }
  return (
    <details className="panel">
      <summary>策划与开篇 · {options.candidates} 个候选</summary>
      <p className="muted">
        预评分仅供比较。必选机制 · {options.requiredMechanisms.join('、') || '不限'}
      </p>
      <div className="row">
        <button className="secondary" onClick={() => start(false)}>
          手写候选
        </button>
        {options.allowUserChoice && (
          <button className="secondary" onClick={() => start(true)}>
            自定开篇
          </button>
        )}
        <button className="secondary" onClick={() => model('openingCompare')}>
          生成开篇
        </button>
      </div>
      {w.openings.map((o, i) => {
        const score = grade(o, t, !verified);
        const update = (change: Partial<Opening>) =>
          patch({ openings: w.openings.map((item, j) => (j === i ? { ...item, ...change } : item)) });
        return (
          <div key={i} className="stack pw-entry">
            <input
              placeholder="开篇机制"
              value={o.mechanism}
              onChange={(e) => update({ mechanism: e.target.value })}
            />
            <textarea
              placeholder="开篇内容"
              value={o.text}
              onChange={(e) => update({ text: e.target.value })}
            />
            <input
              placeholder="承接设计"
              value={o.bridge}
              onChange={(e) => update({ bridge: e.target.value })}
            />
            <input
              placeholder="风险"
              value={o.risk}
              onChange={(e) => update({ risk: e.target.value })}
            />
            {o.scores.map((v, index) => {
              const d = options.rubric?.dimensions.find((x) => x.id === v.id);
              const change = (next: Partial<typeof v>) =>
                update({
                  scores: o.scores.map((item, k) => (k === index ? { ...item, ...next } : item)),
                });
              return (
                <div key={v.id} className="row">
                  <label>
                    {d?.label} / {d?.max}
                    <input
                      type="number"
                      min={0}
                      max={d?.max}
                      value={v.score}
                      onChange={(e) => change({ score: +e.target.value })}
                    />
                  </label>
                  <input
                    placeholder="评分理由"
                    value={v.reason}
                    onChange={(e) => change({ reason: e.target.value })}
                  />
                </div>
              );
            })}
            {score && (
              <small>
                本机得分 {score.total} · {score.pass ? '达到门槛' : '未达门槛'}
                {!verified ? ' · 已按缺证规则封顶' : ''}
              </small>
            )}
            <div>
              <button
                className={w.chosen === i ? 'primary' : 'secondary'}
                disabled={!o.text.trim()}
                onClick={() => patch({ chosen: i })}
              >
                {w.chosen === i ? '已选用' : '采用此开篇'}
              </button>
            </div>
          </div>
        );
      })}
    </details>
  );
}

function Evidence({
  s,
  w,
  patch,
  report,
  attest,
}: {
  s: Snapshot;
  w: Working;
  patch: Patch;
  report?: Report;
  attest: (id: string) => void;
}) {
  const refs = [
    ...s.projectMaterials.filter((r) => w.materialIds.includes(r.id)),
    ...s.sourceItems.filter((r) => w.sourceIds.includes(r.id)),
  ];
  const groups = new Set(refs.map((r) => ('docId' in r ? r.docId : 'url' in r ? r.url || r.id : r.id)));
  return (
    <details className="panel">
      <summary>
        论断与依据 · {w.claims.length} 项 / {groups.size} 组来源
      </summary>
      {w.claims.map((c, i) => {
        const edit = (change: Partial<Claim>) =>
          patch({ claims: w.claims.map((v, k) => (k === i ? { ...v, ...change } : v)) });
        const name = '证据' + i;
        return (
          <div className="stack pw-entry" key={i}>
            <div className="row">
              <select value={c.kind} onChange={(e) => edit({ kind: e.target.value as Claim['kind'] })}>
                {claimTypes.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
              <label>
                <input type="checkbox" checked={c.key} onChange={() => edit({ key: !c.key })} />
                关键论断
              </label>
              <button
                className="secondary"
                onClick={() => patch({ claims: w.claims.filter((_, k) => k !== i) })}
              >
                删除
              </button>
            </div>
            <textarea
              aria-label="论断"
              placeholder="需查证的内容"
              value={c.text}
              onChange={(e) => edit({ text: e.target.value })}
            />
            {!refs.length && <small>请在本期材料勾选证据来源。</small>}
            {refs.map((m) => (
              <div key={m.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={c.refIds.includes(m.id)}
                    onChange={() => edit({ refIds: toggle(c.refIds, m.id) })}
                  />
                  {m.title}
                </label>
                {c.refIds.includes(m.id) && (
                  <pre>
                    {'text' in m
                      ? '原始片段 · 第 ' + m.locators?.start + ' 行\n' + m.text
                      : '检索或手工素材 · ' + (m.url || '手工提供') + '\n' + m.snippet}
                  </pre>
                )}
              </div>
            ))}
            <textarea
              aria-label="核查说明"
              placeholder="出处关系、证据类型、核查过程或待补项"
              value={c.note}
              onChange={(e) => edit({ note: e.target.value })}
            />
            <button
              className="secondary"
              disabled={report?.done.includes(name)}
              onClick={() => attest(name)}
            >
              {report?.done.includes(name) ? '人工已核' : '人工核验'}
            </button>
          </div>
        );
      })}
      <button
        className="secondary"
        onClick={() =>
          patch({ claims: [...w.claims, { text: '', kind: '事实', note: '', refIds: [], key: true }] })
        }
      >
        添加论断
      </button>
    </details>
  );
}

function Publication({
  s,
  item,
  call,
  enabled,
}: {
  s: Snapshot;
  item: Work;
  call: Call;
  enabled: boolean;
}) {
  const [date, setDate] = useState(''),
    [url, setUrl] = useState(''),
    [media, setMedia] = useState(''),
    [duration, setDuration] = useState('');
  const [exact, setExact] = useState(true);
  const facts = s.publicationFacts.filter((x) => x.workId === item.workId);
  const active = facts.filter(
    (f) => f.origin !== 'CORRECTION' && !facts.some((x) => x.supersedesId === f.id),
  );
  return (
    <details>
      <summary>实际发布记录 · {active.length || '未记录'}</summary>
      {active.map((f) => (
        <div className="row pw-entry" key={f.id}>
          <span>
            {f.occurredAt || '日期未记录'} ·{' '}
            {f.draftId === item.id ? '此修订' : f.draftId ? '其他修订' : '版本未知'} ·{' '}
            {f.url || '链接未记录'} · {f.checkedMedia || '未试听'} ·{' '}
            {f.actualDuration ? f.actualDuration + ' 秒' : '实测未记录'}
          </span>
          <button
            disabled={!enabled}
            className="secondary"
            onClick={() =>
              call({ action: 'correct', id: item.id, revision: item.revision ?? 0, factId: f.id })
            }
          >
            纠正误记
          </button>
        </div>
      ))}
      <p className="muted">只记录已发生的发布，不执行发布。未试听或未核实的内容请留空。</p>
      <div className="row">
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <input placeholder="作品链接" value={url} onChange={(e) => setUrl(e.target.value)} />
        <input
          placeholder="成片版本及试听记录"
          value={media}
          onChange={(e) => setMedia(e.target.value)}
        />
        <label>
          实测秒数
          <input type="number" value={duration} onChange={(e) => setDuration(e.target.value)} />
        </label>
        <label>
          <input type="checkbox" checked={exact} onChange={() => setExact(!exact)} />
          确认此修订已发布
        </label>
        <button
          disabled={!enabled}
          className="secondary"
          onClick={() =>
            call({
              action: 'publish',
              id: item.id,
              revision: item.revision ?? 0,
              date,
              url,
              media,
              duration: duration ? Number(duration) : null,
              exact,
            })
          }
        >
          记录实际发布
        </button>
      </div>
    </details>
  );
}

export function WritingPanel({
  topicId,
  planId,
  onChange,
  interviews = [],
  initialTab = 'edit',
}: Props) {
  const [scope] = useState(currentScope),
    [s, show] = useState<Snapshot>();
  const [tab, setTab] = useState(initialTab),
    [busy, pending] = useState(''),
    [error, fail] = useState(''),
    [note, notify] = useState('');
  const [id, select] = useState(''),
    [parent, setParent] = useState(''),
    [enabled, enable] = useState(false);
  const [w, set] = useState<Working>(() => ({
    ...emptyWriting(),
    topicIds: topicId ? [topicId] : [],
    planId: planId ?? '',
  }));
  const [dirty, mark] = useState(!!topicId || !!planId),
    [report, check] = useState<Report>();
  const [hint, ask] = useState(''),
    [change, diff] = useState<{ a: number; b: number; text: string; old: string }>(),
    [undo, remember] = useState('');
  const [filter, setFilter] = useState('');
  const body = useRef<HTMLTextAreaElement>(null),
    locked = useRef(false),
    mounted = useRef(true);
  const api = window.electronAPI!;
  const work = s?.draftAssets.find((x) => x.id === id);
  const source = s?.draftAssets.find((x) => x.id === parent);
  const rev = { id, revision: work?.revision ?? 0 };
  const clean = (x: Working) => {
    set(x);
    mark(false);
    check(undefined);
    diff(undefined);
    remember('');
    ask('');
  };
  const patch: Patch = (x) => {
    set((prev) => ({ ...prev, ...x }));
    mark(true);
    check(undefined);
    diff(undefined);
    notify('');
  };
  async function request(data: Record<string, unknown>) {
    assertCurrent(scope);
    const requestId = crypto.randomUUID();
    pending(requestId);
    const result = await api.writing({ ...data, requestId });
    assertCurrent(scope);
    if (!mounted.current) throw Error('已离开本次创作');
    return result;
  }
  async function run(fn: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    fail('');
    notify('');
    try {
      await fn();
    } catch (e) {
      fail((e as Error).message.replace(/^Error invoking remote method .*?: Error: /, ''));
    } finally {
      locked.current = false;
      pending('');
    }
  }
  async function reload() {
    const next: Snapshot = await request({ action: 'load' });
    show(next);
    onChange();
    return next;
  }
  useEffect(() => {
    mounted.current = true;
    void run(async () => {
      enable((await api.getLicenseStatus()).ok);
      const next: Snapshot = await request({ action: 'load' });
      show(next);
      if (topicId || planId) {
        const plan = next.planEntries.find((x) => x.id === planId);
        const topic = next.topicItems.find((x) => x.id === (topicId ?? plan?.topicId));
        const platform = plan?.platformMode || topic?.platformMode;
        set((x) => ({
          ...x,
          topicIds: topic ? [topic.id] : [],
          platform: !platform || platform === 'ALL_IN_ONE' ? 'VIDEO' : platform,
        }));
      }
    });
    return () => {
      mounted.current = false;
    };
  }, []);
  const leave = () => !dirty || confirm('本稿仍有未保存修改。确定放弃？取消后可先保存草稿。');
  useEffect(() => registerLeaveGuard(leave), [dirty]);
  const call: Call = (data, next) =>
    void run(async () => {
      const result = await request(data);
      if (!['export', 'extract'].includes(String(data.action))) {
        await reload();
        check(undefined);
        notify('已保存');
      }
      next?.(result);
    });
  async function persist() {
    if (id && !dirty) return rev;
    const result = await request({
      action: 'save',
      id,
      parentId: parent,
      expectedRevision: work?.revision ?? source?.revision ?? 0,
      state: w,
    });
    const next = await reload(),
      row = next.draftAssets.find((r) => r.id === result.id)!;
    select(row.id);
    setParent('');
    mark(false);
    notify('草稿已保存 · 第 ' + row.revision + ' 版');
    return { id: row.id, revision: row.revision };
  }
  function open(item?: Work, revise = false) {
    if (!leave()) return;
    const start = emptyWriting();
    if (item) {
      if (!revise && item.workingState) Object.assign(start, item.workingState);
      else {
        start.body = item.content;
        start.title = item.title;
        start.workNo = item.workNo ?? '';
        start.series = item.series ?? '';
        start.platform = item.platform === 'ALL_IN_ONE' ? 'VIDEO' : item.platform;
        start.topicIds = s!.workTopics
          .filter((x) => x.workId === item.workId && x.relation !== 'UNLINKED')
          .sort((a, b) => (a.relation === 'PRIMARY' ? -1 : b.relation === 'PRIMARY' ? 1 : 0))
          .map((x) => x.topicId);
        if (item.materialId) start.materialIds = [item.materialId];
        if (item.format) {
          const template = s!.activeRules.find(
            (x) => x.kind === 'TEMPLATE' && JSON.stringify(x.template) === JSON.stringify(item.format),
          );
          if (template) {
            start.templateId = template.id;
            start.attachments = item.attachments ?? {};
          }
        }
      }
    }
    select(revise ? '' : (item?.id ?? ''));
    setParent(revise ? (item?.id ?? '') : '');
    clean(start);
    mark(revise);
    setTab('edit');
    fail('');
    notify('');
  }
  function model(task: string) {
    const a = body.current?.selectionStart ?? 0,
      b = body.current?.selectionEnd ?? 0;
    if (task === 'rewrite' && (!hint.trim() || a === b)) {
      fail('请在正文中选取要改写的段落，并填写要求。');
      return;
    }
    if ((dirty || !id) && !confirm('模型任务需要绑定稿件版本。保存草稿后继续审核外发内容？')) return;
    void run(async () => {
      const ref = await persist();
      const data = await request({
        action: 'model',
        task,
        ...ref,
        range: task === 'rewrite' ? [a, b] : null,
        hint: task === 'rewrite' ? hint : '',
      });
      if (task === 'openingCompare') patch({ openings: data.openings, chosen: -1, supplied: false });
      if (task === 'projectCompose') {
        const claims = data.claims.map((c: Claim) => ({ ...c, note: '', key: c.kind === '事实' }));
        for (const text of data.missingFacts)
          claims.push({ text, kind: '争议', refIds: [], note: '待补材料', key: true });
        remember(w.body);
        patch({ title: data.title, body: data.body, claims });
      }
      if (task === 'projectReview') check(await request({ action: 'check', ...ref }));
      if (task === 'rewrite') diff({ a, b, text: data.replacement, old: w.body });
      if (task === 'publishKit') {
        const { title, ...attachments } = data;
        patch({ title: title || w.title, attachments });
      }
    });
  }
  function inspect(checkId?: string) {
    if ((dirty || !id) && !confirm('保存当前草稿后检查此版本？')) return;
    void run(async () => {
      const ref = await persist();
      if (checkId) await request({ action: 'attest', ...ref, checkId });
      check(await request({ action: 'check', ...ref }));
    });
  }
  function exportWork(item: Work) {
    return (['md', 'docx'] as const).map((format) => (
      <button
        key={format}
        className="secondary"
        disabled={!!busy}
        onClick={() => call({ action: 'export', format, id: item.id, revision: item.revision ?? 0 })}
      >
        导出 {format.toUpperCase()}
      </button>
    ));
  }
  if (!s)
    return (
      <div className="creative-page">
        <div className="panel">{error || '正在读取项目资料…'}</div>
      </div>
    );
  const formats = s.activeRules.filter((x) => x.kind === 'TEMPLATE' && x.template);
  const t = formats.find((x) => x.id === w.templateId)?.template ?? basicTemplate(w.platform);
  const count = lengthOf(spoken(w), t.count?.method);
  const sec = duration(count, t.count?.speed);
  const selectedSources = [...w.materialIds, ...w.sourceIds];
  const updateTemplate = (templateId: string, platform: Working['platform']) => {
    if (
      (w.openings.length || Object.keys(w.attachments).length) &&
      !confirm('更换稿型将清除开篇候选和发布材料。继续吗？')
    )
      return;
    patch({ templateId, platform, openings: [], chosen: -1, attachments: {}, supplied: false });
  };
  function list(
    title: string,
    values: { id: string; title: string; text?: string }[],
    key: 'topicIds' | 'materialIds' | 'sourceIds' | 'strategyIds',
    max: number,
  ) {
    return (
      <details>
        <summary>
          {title} · {w[key].length}
        </summary>
        <div className="pw-list">
          {!values.length && <small>暂无可用资料</small>}
          {values.map((v) => (
            <div key={v.id}>
              <label>
                <input
                  type="checkbox"
                  checked={w[key].includes(v.id)}
                  disabled={w[key].length >= max && !w[key].includes(v.id)}
                  onChange={() => {
                    const ids = toggle(w[key], v.id);
                    patch({
                      [key]: ids,
                      ...(selectedSources.includes(v.id)
                        ? {
                            claims: w.claims.map((c) => ({
                              ...c,
                              refIds: c.refIds.filter((x) => x !== v.id),
                            })),
                          }
                        : {}),
                    });
                  }}
                />
                {key === 'topicIds' && v.id === w.topicIds[0] ? '主选题 · ' : ''}
                {v.title}
              </label>
              {v.text && w[key].includes(v.id) && <pre>{v.text}</pre>}
            </div>
          ))}
          {w[key]
            .filter((id) => !values.some((x) => x.id === id))
            .map((id) => (
              <button
                className="secondary"
                key={id}
                onClick={() => patch({ [key]: toggle(w[key], id) })}
              >
                移除失效引用
              </button>
            ))}
        </div>
      </details>
    );
  }
  const active = s.activeRules.filter((r) => ['PROFILE', 'RULE'].includes(r.kind) && applicable(r, w));
  return (
    <div className="creative-page pw">
      <div className="stack pw-wrap">
        <div className="row cw-between">
          <div className="row">
            {(Object.keys(tabs) as (keyof typeof tabs)[]).map((k) => (
              <button
                key={k}
                className={k === tab ? 'primary' : 'secondary'}
                disabled={!!busy}
                onClick={() => {
                  setTab(k);
                  fail('');
                }}
              >
                {tabs[k]}
              </button>
            ))}
          </div>
          <div className="row">
            {busy && (
              <button className="secondary" onClick={() => api.cancelGeneration(busy)}>
                取消任务
              </button>
            )}
            <button className="secondary" disabled={!enabled || !!busy} onClick={() => open()}>
              新建创作
            </button>
            {tab === 'edit' && (
              <button
                className="primary"
                disabled={!enabled || !!busy || (!dirty && !!id)}
                onClick={() =>
                  void run(async () => {
                    await persist();
                  })
                }
              >
                保存草稿
              </button>
            )}
          </div>
        </div>
        <div className="pw-notice">
          {error ? (
            <p role="alert">{error}</p>
          ) : (
            <small>
              {busy
                ? '处理中，请稍候…'
                : note ||
                  (!enabled
                    ? '只读 · 请先完成激活'
                    : dirty
                      ? '本稿有未保存修改'
                      : '仅本地保存，不自动发布')}
            </small>
          )}
        </div>
        <fieldset disabled={!!busy}>
          {tab === 'policy' && (
            <WritingPolicy interviews={interviews} s={s} call={call} enabled={enabled} />
          )}
          {tab === 'works' && (
            <div className="stack">
              <input
                aria-label="搜索作品"
                placeholder="按标题、系列或作品编号查找"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              {!s.draftAssets.length && <p className="muted">还没有作品，可直接新建创作。</p>}
              {s.draftAssets
                .filter((x) => !x.hidden && [x.title, x.workNo, x.series].join('').includes(filter))
                .sort((a, b) => b.updatedAt - a.updatedAt)
                .map((x) => (
                  <section className="panel stack" key={x.id}>
                    <div className="row">
                      <h2>{x.title}</h2>
                      <small>
                        {x.series} {x.workNo} · 修订 {x.revisionNo ?? 1} ·{' '}
                        {x.imported
                          ? '导入原件'
                          : x.editorialState === 'FINAL'
                            ? '已定稿'
                            : x.workingState
                              ? '草稿'
                              : '历史文稿'}{' '}
                        ·{' '}
                        {x.status === 'PUBLISHED'
                          ? '已发布'
                          : x.publicationState === 'WORK_PUBLISHED'
                            ? '该作品曾发布'
                            : '发布未知'}
                      </small>
                    </div>
                    <details>
                      <summary>正文与交付材料 · {x.charCount} 字</summary>
                      <pre>{x.content}</pre>
                      {Object.entries(x.attachments ?? {}).map(([k, v]) => (
                        <pre key={k}>
                          {k} · {v}
                        </pre>
                      ))}
                      <button className="secondary" onClick={() => api.copy(x.content)}>
                        复制正文
                      </button>
                    </details>
                    <div className="row">
                      {x.workingState && (
                        <button className="primary" onClick={() => open(x)}>
                          继续创作
                        </button>
                      )}
                      {!x.workingState && (
                        <button className="secondary" disabled={!enabled} onClick={() => open(x, true)}>
                          基于此稿新建修订
                        </button>
                      )}
                      {exportWork(x)}
                      {x.workingState && (
                        <button
                          className="secondary"
                          disabled={!enabled}
                          onClick={() => {
                            if (confirm('删除此草稿？已记录的发布事实继续保留。'))
                              call({ action: 'remove', id: x.id, revision: x.revision }, () => {
                                if (x.id === id) {
                                  clean(emptyWriting());
                                  select('');
                                }
                              });
                          }}
                        >
                          删除草稿
                        </button>
                      )}
                    </div>
                    <Publication s={s} item={x} call={call} enabled={enabled} />
                  </section>
                ))}
            </div>
          )}
          {tab === 'edit' && (
            <div className="pw-editor">
              <section className="panel stack pw-assets">
                <h2>本期材料</h2>
                <label>
                  发布平台
                  <select
                    value={w.platform}
                    onChange={(e) => updateTemplate('', e.target.value as Working['platform'])}
                  >
                    <Options items={platforms} />
                  </select>
                </label>
                <label>
                  稿型
                  <select
                    value={w.templateId}
                    onChange={(e) =>
                      updateTemplate(
                        e.target.value,
                        formats.find((x) => x.id === e.target.value)?.template?.platform ?? w.platform,
                      )
                    }
                  >
                    <option value="">基本稿型 · 不限字数</option>
                    {w.templateId && !formats.some((x) => x.id === w.templateId) && (
                      <option value={w.templateId}>已变更，请重选</option>
                    )}
                    {formats.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name} v{x.version}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  交付范围
                  <select
                    value={w.delivery}
                    onChange={(e) => patch({ delivery: e.target.value as Working['delivery'] })}
                  >
                    <Options items={{ PLAN: '仅策划', BODY: '仅正文', FULL: '完整稿包' }} />
                  </select>
                </label>
                <details>
                  <summary>档案与规则 · {active.length}</summary>
                  {!active.length && <small>未设置，按本次要求写作。</small>}
                  {active.map((x) => (
                    <p key={x.id}>
                      {x.name} v{x.version} · {x.message}
                    </p>
                  ))}
                </details>
                {list(
                  '选题',
                  s.topicItems
                    .filter((x) => x.status !== 'ARCHIVED')
                    .map((x) => ({ ...x, text: x.angle })),
                  'topicIds',
                  30,
                )}
                {w.topicIds.map((x) => (
                  <small key={x}>{s.topicItems.find((t) => t.id === x)?.title}</small>
                ))}
                {list(
                  '资料与作品片段',
                  s.projectMaterials
                    .filter(
                      (x) =>
                        !x.restricted && !['DOCUMENT', 'CASE', 'OPERATIONS', 'TOPIC'].includes(x.kind),
                    )
                    .map((x) => ({
                      ...x,
                      title: x.title + (s.grants[x.id] ? '' : ' · 仅本机'),
                      text: s.grants[x.id]?.excerpt || x.text,
                    })),
                  'materialIds',
                  7,
                )}
                {list(
                  '素材来源',
                  s.sourceItems.map((x) => ({ ...x, text: x.snippet })),
                  'sourceIds',
                  5,
                )}
                {list(
                  'Skill（最多 2 项）',
                  [
                    ...s.writingStrategies
                      .filter((x) => x.isEnabled)
                      .map((x) => ({ id: x.id, title: x.name, text: x.rules.join('\n') })),
                    ...s.activeRules
                      .filter((x) => x.kind === 'METHOD')
                      .map((x) => ({ id: x.id, title: '实验 · ' + x.name, text: x.message })),
                  ],
                  'strategyIds',
                  2,
                )}
                <label>
                  系列
                  <input
                    value={w.series}
                    placeholder="选填"
                    onChange={(e) => patch({ series: e.target.value })}
                  />
                </label>
                <label>
                  作品编号
                  <input
                    value={w.workNo}
                    placeholder="选填，保留前导零"
                    onChange={(e) => patch({ workNo: e.target.value })}
                  />
                </label>
                <label>
                  固定署名
                  <input value={w.signature} onChange={(e) => patch({ signature: e.target.value })} />
                </label>
              </section>
              <div className="stack">
                <section className="panel stack">
                  <h2>策划与正文</h2>
                  <textarea
                    aria-label="关键问题"
                    value={w.brief}
                    placeholder="本期目标、关键问题和创作要求"
                    onChange={(e) => patch({ brief: e.target.value })}
                  />
                  <div className="split">
                    <input
                      value={w.structure}
                      placeholder="主要结构"
                      onChange={(e) => patch({ structure: e.target.value })}
                    />
                    <input
                      value={w.voice}
                      placeholder="表达风格与视角"
                      onChange={(e) => patch({ voice: e.target.value })}
                    />
                  </div>
                </section>
                <Openings
                  t={t}
                  w={w}
                  patch={patch}
                  model={model}
                  verified={
                    !!report &&
                    w.claims.some((c) => c.key) &&
                    w.claims.every((c, i) => !c.key || report.done.includes('证据' + i))
                  }
                />
                <section className="panel stack">
                  <input
                    value={w.title}
                    aria-label="作品标题"
                    placeholder="标题"
                    onChange={(e) => patch({ title: e.target.value })}
                  />
                  <textarea
                    ref={body}
                    aria-label="作品正文"
                    rows={13}
                    value={w.body}
                    placeholder="手写正文，或审核所选材料后生成"
                    onChange={(e) => patch({ body: e.target.value })}
                  />
                  <div className="row">
                    <button
                      className="primary"
                      disabled={!enabled || w.delivery === 'PLAN'}
                      onClick={() => model('projectCompose')}
                    >
                      生成正文
                    </button>
                    <button className="secondary" disabled={!w.body} onClick={() => api.copy(w.body)}>
                      复制正文
                    </button>
                    {undo && (
                      <button
                        className="secondary"
                        onClick={() => {
                          patch({ body: undo });
                          remember('');
                        }}
                      >
                        撤回改写
                      </button>
                    )}
                  </div>
                  <div className="row">
                    <input
                      value={hint}
                      placeholder="选中正文片段后填写改写要求"
                      onChange={(e) => ask(e.target.value)}
                    />
                    <button
                      className="secondary"
                      disabled={!enabled}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => model('rewrite')}
                    >
                      仅改选中段
                    </button>
                  </div>
                  {change && (
                    <>
                      <pre>原段落 · {change.old.slice(change.a, change.b)}</pre>
                      <pre>替换为 · {change.text}</pre>
                      <div className="row">
                        <button
                          className="primary"
                          disabled={change.old !== w.body}
                          onClick={() => {
                            remember(w.body);
                            patch({
                              body: w.body.slice(0, change.a) + change.text + w.body.slice(change.b),
                            });
                          }}
                        >
                          确认替换
                        </button>
                        <button className="secondary" onClick={() => diff(undefined)}>
                          放弃
                        </button>
                      </div>
                    </>
                  )}
                </section>
                <Evidence s={s} w={w} patch={patch} report={report} attest={inspect} />
              </div>
              <div className="stack">
                <section className="panel stack">
                  <h2>交付结果</h2>
                  <b>
                    {count} 字 {t.count ? ' / ' + t.count.min + '–' + t.count.max : ''}
                  </b>
                  {w.platform === 'VIDEO' && (
                    <>
                      <label>
                        <input
                          type="checkbox"
                          checked={w.readTitle}
                          onChange={() => patch({ readTitle: !w.readTitle })}
                        />
                        标题参与口播
                      </label>
                      <small>{sec ? '预计 ' + sec.join('–') + ' 秒' : '未设置语速，不估时'}</small>
                    </>
                  )}
                  {t.output.map((k) =>
                    k === 'title' || k === 'body' ? null : (
                      <label key={k}>
                        {outputs[k]}
                        <textarea
                          value={w.attachments[k] ?? ''}
                          onChange={(e) =>
                            patch({ attachments: { ...w.attachments, [k]: e.target.value } })
                          }
                        />
                      </label>
                    ),
                  )}
                  {t.output.length > 1 && (
                    <button
                      className="secondary"
                      disabled={!enabled || w.delivery !== 'FULL'}
                      onClick={() => model('publishKit')}
                    >
                      生成发布材料
                    </button>
                  )}
                </section>
                <section className="panel stack">
                  <h2>检查与定稿</h2>
                  <div className="row">
                    <button className="secondary" onClick={() => inspect()}>
                      本地检查
                    </button>
                    <button
                      className="secondary"
                      disabled={!enabled}
                      onClick={() => model('projectReview')}
                    >
                      独立审稿
                    </button>
                  </div>
                  {!report ? (
                    <small>当前版本未检测</small>
                  ) : (
                    <>
                      {report.errors.map((v, i) => (
                        <p role="alert" key={i}>
                          {v}
                        </p>
                      ))}
                      {report.warnings.map((v) => (
                        <p key={v}>{v}</p>
                      ))}
                      {report.issues.map((v, i) => (
                        <details key={i}>
                          <summary>
                            {i + 1} · {v.reason}
                          </summary>
                          <p>{v.quote}</p>
                          <p>{v.suggestion}</p>
                        </details>
                      ))}
                      <details>
                        <summary>
                          {report.duplicates.length
                            ? '存在相同片段 · ' + report.duplicates.length
                            : '未发现相同片段'}
                        </summary>
                        {report.duplicates.map((v, i) => (
                          <p key={i}>
                            {v.kind} · {v.title} · 本稿第 {v.left + 1} 字 / 原稿第 {v.right + 1} 字 ·{' '}
                            {v.fragment}
                          </p>
                        ))}
                      </details>
                      {report.checks.map((k) => (
                        <button
                          key={k}
                          className="secondary"
                          disabled={!enabled || report.done.includes(k)}
                          onClick={() => inspect(k)}
                        >
                          {report.done.includes(k) ? '已核 · ' : ''}
                          {k}
                        </button>
                      ))}
                      <button
                        className="primary"
                        disabled={
                          !enabled ||
                          !!report.errors.length ||
                          report.checks.some((k) => !report.done.includes(k))
                        }
                        onClick={() =>
                          call({ action: 'finalize', ...rev }, () => {
                            clean(emptyWriting());
                            select('');
                            setTab('works');
                          })
                        }
                      >
                        确认定稿
                      </button>
                    </>
                  )}
                  {work && !dirty && <div className="row">{exportWork(work)}</div>}
                </section>
              </div>
            </div>
          )}
        </fieldset>
      </div>
    </div>
  );
}

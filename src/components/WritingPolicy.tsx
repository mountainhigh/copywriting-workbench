import { approvedAnswers, type InterviewRecord } from '../core/interview';
import { useState } from 'react';
import { basicTemplate, emptyDefinition } from '../core/writing';
import {
  checks,
  platforms,
  profileFields,
  outputs,
  stages,
  type Definition,
  type Rule,
  type Snapshot,
  type Template,
  type Use,
  type Field,
  type Platform,
} from '../types/writing';

export type Call = (request: Record<string, unknown>, next?: (value: any) => void) => void;
export function toggle<T>(a: T[], v: T) {
  return a.includes(v) ? a.filter((x) => x !== v) : [...a, v];
}
export function Options({ items }: { items: Record<string, string> }) {
  return (
    <>
      {Object.entries(items).map(([id, title]) => (
        <option key={id} value={id}>
          {title}
        </option>
      ))}
    </>
  );
}
function Uses({ value, change }: { value: Use[]; change: (values: Use[]) => void }) {
  return (
    <div className="row">
      {(Object.keys(stages) as Use[]).map((k) => (
        <label key={k}>
          <input
            type="checkbox"
            checked={value.includes(k)}
            onChange={() => change(toggle(value, k))}
          />
          {stages[k]}
        </label>
      ))}
      {!value.length && <small>仅本机</small>}
    </div>
  );
}

function Schema({ t, update }: { t: Template; update: (v: Template) => void }) {
  const patch = (change: Partial<Template>) => update({ ...t, ...change });
  const c = t.count,
    o = t.opening,
    r = o.rubric;
  const opening = (change: Partial<typeof o>) => patch({ opening: { ...o, ...change } });
  const [tags, setTags] = useState(o.requiredMechanisms.join('、'));
  const num = (label: string, value: number, save: (n: number) => void, min = 0, max = 10) => (
    <label>
      {label}
      <input
        aria-label={label}
        type="number"
        value={value}
        min={min}
        max={max}
        onChange={(e) => save(Number(e.target.value))}
      />
    </label>
  );
  return (
    <div className="stack">
      <label>
        平台
        <select
          value={t.platform}
          onChange={(e) => patch({ platform: e.target.value as Platform, count: null })}
        >
          <Options items={platforms} />
        </select>
      </label>
      {t.platform === 'VIDEO' && (
        <label>
          <input
            type="checkbox"
            checked={!!c}
            onChange={() =>
              patch({
                count: c
                  ? null
                  : { method: 'NON_WHITESPACE', min: 600, max: 800, hard: false, speed: null },
              })
            }
          />
          设置口播篇幅
        </label>
      )}
      {c && (
        <>
          <div className="row">
            {num('最少字数', c.min, (min) => patch({ count: { ...c, min } }), 100, 5000)}
            {num('最多字数', c.max, (max) => patch({ count: { ...c, max } }), 100, 5000)}
            <select
              value={c.method}
              onChange={(e) => patch({ count: { ...c, method: e.target.value as typeof c.method } })}
            >
              <option value="NON_WHITESPACE">去空白 · 含标点和数字</option>
              <option value="HAN">仅汉字</option>
            </select>
            <label>
              <input
                type="checkbox"
                checked={c.hard}
                onChange={() => patch({ count: { ...c, hard: !c.hard } })}
              />
              强制篇幅
            </label>
          </div>
          <div className="row">
            <label>
              <input
                type="checkbox"
                checked={!!c.speed}
                onChange={() => patch({ count: { ...c, speed: c.speed ? null : [200, 240] } })}
              />
              估算时长
            </label>
            {c.speed && (
              <>
                {num(
                  '最慢字/分',
                  c.speed[0],
                  (v) => patch({ count: { ...c, speed: [v, c.speed![1]] } }),
                  1,
                  3000,
                )}
                {num(
                  '最快字/分',
                  c.speed[1],
                  (v) => patch({ count: { ...c, speed: [c.speed![0], v] } }),
                  1,
                  3000,
                )}
              </>
            )}
          </div>
        </>
      )}
      <div className="row">
        {num('开篇候选', o.candidates, (candidates) => opening({ candidates }), 1, 5)}
        <label>
          必选机制
          <input
            placeholder="多个用顿号分隔"
            value={tags}
            onChange={(e) => {
              setTags(e.target.value);
              opening({
                requiredMechanisms: e.target.value
                  .split(/[、，,]/)
                  .map((x) => x.trim())
                  .filter(Boolean),
              });
            }}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={o.allowUserChoice}
            onChange={() => opening({ allowUserChoice: !o.allowUserChoice })}
          />
          允许自定开篇
        </label>
        <label>
          <input
            type="checkbox"
            checked={!!r}
            onChange={() => opening({ rubric: r ? null : { dimensions: [], caps: [], totalMin: 0 } })}
          />
          配置开篇评分
        </label>
      </div>
      {r && (
        <>
          {r.dimensions.map((d) => {
            const cap = r.caps.find((c) => c.dimension === d.id),
              others = r.caps.filter((c) => c !== cap);
            const edit = (change: Partial<typeof d>) =>
              opening({
                rubric: {
                  ...r,
                  dimensions: r.dimensions.map((x) => (x === d ? { ...x, ...change } : x)),
                },
              });
            const setCap = (value: number | null) =>
              opening({
                rubric: {
                  ...r,
                  caps:
                    value === null
                      ? others
                      : [...others, { condition: 'UNRESOLVED_KEY_CLAIM', dimension: d.id, max: value }],
                },
              });
            return (
              <div className="row pw-score" key={d.id}>
                <input
                  placeholder="维度名称"
                  value={d.label}
                  onChange={(e) => edit({ label: e.target.value })}
                />
                {num('单项门槛', d.min, (min) => edit({ min }))}
                {num('满分', d.max, (max) => edit({ max }))}
                <label>
                  <input type="checkbox" checked={!!cap} onChange={() => setCap(cap ? null : 0)} />
                  缺证封顶
                </label>
                {cap && num('封顶', cap.max, setCap)}
                <button
                  className="secondary"
                  onClick={() =>
                    opening({
                      rubric: { ...r, caps: others, dimensions: r.dimensions.filter((x) => x !== d) },
                    })
                  }
                >
                  移除
                </button>
              </div>
            );
          })}
          <div className="row">
            <button
              disabled={r.dimensions.length >= 8}
              className="secondary"
              onClick={() =>
                opening({
                  rubric: {
                    ...r,
                    dimensions: [
                      ...r.dimensions,
                      { id: crypto.randomUUID().slice(0, 8), label: '', min: 1, max: 3 },
                    ],
                  },
                })
              }
            >
              增加评分维度
            </button>
            {num('总分门槛', r.totalMin, (totalMin) => opening({ rubric: { ...r, totalMin } }), 0, 80)}
          </div>
        </>
      )}
      <div className="row">
        <label>
          <input
            type="checkbox"
            checked={t.evidence.requireKeyClaims}
            onChange={() => patch({ evidence: { requireKeyClaims: !t.evidence.requireKeyClaims } })}
          />
          关键论断必须核实
        </label>
        {(Object.keys(checks) as (keyof typeof checks)[]).map((k) => (
          <label key={k}>
            <input
              type="checkbox"
              checked={t.checks.includes(k)}
              disabled={k === 'manualReview'}
              onChange={() => patch({ checks: toggle(t.checks, k) })}
            />
            {checks[k]}
          </label>
        ))}
      </div>
      <b>交付栏目 · 按勾选顺序排列，正文始终在前</b>
      <div className="row">
        {(Object.keys(outputs) as Field[]).map((k) => (
          <label key={k}>
            <input
              type="checkbox"
              disabled={k === 'body'}
              checked={t.output.includes(k)}
              onChange={() => patch({ output: toggle(t.output, k) })}
            />
            {outputs[k]}
          </label>
        ))}
      </div>
      <small>{t.output.map((k) => outputs[k]).join(' → ')}</small>
    </div>
  );
}

const kinds = { PROFILE: '账号档案', RULE: '正式规则', METHOD: '实验方法', TEMPLATE: '稿型模板' };
const constraints = {
  PROMPT: '模型提示',
  HUMAN: '人工核查',
  REQUIRED: '正文必须包含',
  FORBID: '正文禁止出现',
};
export function WritingPolicy({
  s,
  call,
  enabled,
  interviews,
}: {
  interviews: InterviewRecord[];
  s: Snapshot;
  call: Call;
  enabled: boolean;
}) {
  const [d, set] = useState<Definition>(emptyDefinition),
    [old, setOld] = useState('');
  const [mid, setMid] = useState(''),
    [excerpt, setExcerpt] = useState(''),
    [uses, setUses] = useState<Use[]>([]);
  const [suggestions, suggest] = useState<{
    candidates: { name: string; message: string }[];
    missing: string[];
  }>();
  const mapped: Record<string, Definition['field']> = {
    identity: 'identity',
    coreAdvantage: 'value',
    toneAndStyle: 'tone',
    targetAudience: 'audience',
    forbiddenRules: 'boundary',
  };
  const interview = interviews.find((x) => x.workspaceId === s.workspaceId && x.status === 'COMPLETE');
  const fields = approvedAnswers(interview?.answers ?? []).filter((a) => mapped[a.questionId]);
  const m = s.projectMaterials.find((r) => r.id === mid);
  const eligible =
    m &&
    !m.restricted &&
    m.sourceState === 'CURRENT' &&
    !['CASE', 'OPERATIONS', 'DOCUMENT'].includes(m.kind);
  const canExtract = eligible && ['RULE', 'PROFILE', 'METHOD', 'REFERENCE'].includes(m.kind);
  const patch = (next: Partial<Definition>) => set({ ...d, ...next });
  function revise(row: Rule) {
    const next = emptyDefinition();
    for (const k of Object.keys(next) as (keyof Definition)[]) Object.assign(next, { [k]: row[k] });
    setOld(row.id);
    set(next);
  }
  function reset(kind: Definition['kind'] = 'PROFILE') {
    setOld('');
    set({ ...emptyDefinition(), kind, template: kind === 'TEMPLATE' ? basicTemplate() : null });
  }
  function importExcerpt(message: string, name: string) {
    if (!m) return;
    const kind = m.kind === 'RULE' || m.kind === 'METHOD' ? m.kind : 'PROFILE';
    setOld('');
    set({ ...emptyDefinition(), sourceId: m.id, kind, name, message, excerpt });
  }
  return (
    <div className="stack">
      <section className="panel stack">
        <h2>材料授权</h2>
        <p className="muted">
          按片段确认用途。提炼只发送本次选段，结果仍要审核。资料更新后，请重新核对权限。
        </p>
        <select
          aria-label="选择材料"
          value={mid}
          onChange={(e) => {
            const id = e.target.value;
            setMid(id);
            setExcerpt(s.grants[id]?.excerpt ?? '');
            setUses(s.grants[id]?.uses ?? []);
            suggest(undefined);
          }}
        >
          <option value="">选择已导入的材料</option>
          {s.projectMaterials
            .filter((m) => m.kind !== 'DOCUMENT')
            .map((x) => (
              <option key={x.id} value={x.id}>
                {s.grants[x.id] ? '已审核' : '仅本机'} · {x.title} · 行 {x.locators?.start}
              </option>
            ))}
        </select>
        {m && (
          <>
            <small>
              材料版本 {m.revision} · 行 {m.locators?.start}–{m.locators?.end} · {m.locators?.heading}
            </small>
            <textarea
              aria-label="材料原文"
              rows={5}
              value={m.text}
              readOnly
              onSelect={(e) => {
                const { selectionStart: a, selectionEnd: b } = e.currentTarget;
                if (a < b) {
                  setExcerpt(m.text.slice(a, b));
                  suggest(undefined);
                }
              }}
            />
            {eligible ? (
              <>
                <p>圈选上方片段或在下方粘贴原文。自有作品只选择有权使用的部分。</p>
                <textarea
                  aria-label="允许片段"
                  rows={3}
                  value={excerpt}
                  onChange={(e) => {
                    setExcerpt(e.target.value);
                    suggest(undefined);
                  }}
                />
                <Uses value={uses} change={setUses} />
                <div className="row">
                  <button
                    disabled={!enabled || !uses.length || !excerpt}
                    className="primary"
                    onClick={() =>
                      call({ action: 'approve', id: m.id, revision: m.revision, excerpt, uses })
                    }
                  >
                    核准片段用途
                  </button>
                  {canExtract && (
                    <>
                      <button
                        disabled={!enabled || !excerpt}
                        className="secondary"
                        onClick={() => importExcerpt(excerpt, m.title)}
                      >
                        手动整理
                      </button>
                      <button
                        disabled={!enabled || !excerpt}
                        className="secondary"
                        onClick={() =>
                          call({ action: 'extract', id: m.id, revision: m.revision, excerpt }, suggest)
                        }
                      >
                        从所选片段辅助提炼
                      </button>
                    </>
                  )}
                  {s.grants[m.id] && (
                    <button className="secondary" onClick={() => call({ action: 'revoke', id: m.id })}>
                      撤销授权
                    </button>
                  )}
                </div>
                {suggestions && (
                  <>
                    <small>以下仅为待审候选 · 待补 {suggestions.missing.join('、') || '无'}</small>
                    {suggestions.candidates.map((c, i) => (
                      <div key={i}>
                        {c.name} · {c.message}{' '}
                        <button className="secondary" onClick={() => importExcerpt(c.message, c.name)}>
                          带入审核
                        </button>
                      </div>
                    ))}
                  </>
                )}
              </>
            ) : (
              <small>受限、研究案例、运营或已变化的材料只供本机查阅。</small>
            )}
          </>
        )}
      </section>
      <div className="pw-policy">
        <section className="panel stack">
          <h2>项目档案与规范</h2>
          {!!fields.length && (
            <details>
              <summary>从当前已审核访谈整理档案</summary>
              <p className="muted">只列出本人已核准的回答。带入后请重新选择用途，单独审核保存。</p>
              {fields.map((a) => {
                const field = mapped[a.questionId];
                const prior = s.currentRules.find((r) => r.kind === 'PROFILE' && r.field === field);
                return (
                  <div key={a.questionId}>
                    <p>
                      {profileFields[field]} · {a.text}
                    </p>
                    <button
                      className="secondary"
                      disabled={!enabled}
                      onClick={() => {
                        setOld(prior?.id ?? '');
                        set({
                          ...emptyDefinition(),
                          field,
                          name: profileFields[field],
                          message: a.text,
                        });
                      }}
                    >
                      带入{profileFields[field]}审核
                    </button>
                  </div>
                );
              })}
            </details>
          )}
          {s.currentRules.length === 0 && (
            <p className="muted">尚无配置，可直接手写，也可先设置稿型。</p>
          )}
          {s.currentRules.map((row) => (
            <details key={row.id}>
              <summary>
                {kinds[row.kind]} · {row.name} v{row.version} {!s.grants[row.id] ? '（已失效）' : ''}
              </summary>
              <p>{row.message}</p>
              <small>{row.stages.map((x) => stages[x]).join('、') || '仅本机'}</small>
              {row.excerpt && <pre>{row.excerpt}</pre>}
              <div className="row">
                <button disabled={!enabled} className="secondary" onClick={() => revise(row)}>
                  修订
                </button>
                {row.kind === 'METHOD' && (
                  <button
                    className="secondary"
                    disabled={!enabled}
                    onClick={() => {
                      revise(row);
                      setOld('');
                      set((prev) => ({ ...prev, kind: 'RULE', stages: [] }));
                    }}
                  >
                    提为待审规则
                  </button>
                )}
                {s.grants[row.id] && (
                  <button className="secondary" onClick={() => call({ action: 'revoke', id: row.id })}>
                    撤销
                  </button>
                )}
              </div>
              {s.projectRules
                .filter((x) => x.ruleKey === row.ruleKey && x.version < row.version)
                .map((prev) => (
                  <details key={prev.id}>
                    <summary>历史版本 v{prev.version}</summary>
                    <pre>{prev.message || JSON.stringify(prev.template, null, 2)}</pre>
                  </details>
                ))}
            </details>
          ))}
        </section>
        <section className="panel stack">
          <h2>{old ? '修订配置' : '新增配置'}</h2>
          <div className="row">
            <select
              aria-label="配置类别"
              disabled={!!old}
              value={d.kind}
              onChange={(e) => {
                const kind = e.target.value as Definition['kind'];
                if (d.sourceId && kind !== 'TEMPLATE') patch({ kind });
                else reset(kind);
              }}
            >
              <Options items={kinds} />
            </select>
            {d.kind === 'PROFILE' && (
              <select
                aria-label="档案字段"
                disabled={!!old}
                value={d.field}
                onChange={(e) => patch({ field: e.target.value as Definition['field'] })}
              >
                <Options items={profileFields} />
              </select>
            )}
            <button className="secondary" onClick={() => reset()}>
              清空
            </button>
          </div>
          {d.excerpt && <pre>来源片段 · {d.excerpt}</pre>}
          <input
            aria-label="配置名称"
            placeholder="名称"
            value={d.name}
            onChange={(e) => patch({ name: e.target.value })}
          />
          {d.kind === 'TEMPLATE' && d.template ? (
            <Schema key={old} t={d.template} update={(template) => patch({ template })} />
          ) : (
            <>
              <textarea
                aria-label="规则要求"
                placeholder="档案字段内容、方法或规则要求"
                value={d.message}
                onChange={(e) => patch({ message: e.target.value })}
              />
              {d.kind !== 'PROFILE' && (
                <textarea
                  placeholder="禁止项及不适用情形"
                  value={d.avoid}
                  onChange={(e) => patch({ avoid: e.target.value })}
                />
              )}
              {d.kind === 'RULE' && (
                <div className="row">
                  <select
                    aria-label="规则类型"
                    value={d.constraint}
                    onChange={(e) => patch({ constraint: e.target.value as Definition['constraint'] })}
                  >
                    <Options items={constraints} />
                  </select>
                  <select
                    aria-label="适用平台"
                    value={d.platform}
                    onChange={(e) => patch({ platform: e.target.value as Definition['platform'] })}
                  >
                    <option value="ALL">全部平台</option>
                    <Options items={platforms} />
                  </select>
                  <select
                    aria-label="适用稿型"
                    value={d.templateId}
                    onChange={(e) => patch({ templateId: e.target.value })}
                  >
                    <option value="">全部稿型</option>
                    {s.activeRules
                      .filter((t) => t.kind === 'TEMPLATE')
                      .map((x) => (
                        <option value={x.id} key={x.id}>
                          {x.name}
                        </option>
                      ))}
                  </select>
                </div>
              )}
              <b>允许用途</b>
              <Uses value={d.stages} change={(stages) => patch({ stages })} />
              {d.kind === 'METHOD' && <small>实验方法仅在创作时主动选择后启用。</small>}
            </>
          )}
          <div className="row">
            <button
              className="primary"
              disabled={!enabled}
              onClick={() => call({ action: 'define', previousId: old, definition: d }, () => reset())}
            >
              审核并保存
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}

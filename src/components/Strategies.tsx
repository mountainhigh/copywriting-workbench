import { currentScope, assertCurrent, registerLeaveGuard } from '../core/project';
import { commit } from '../db/creative';
import { useEffect, useState } from 'react';
import { baseRow, belongs } from '../core/creative';
import { skillMarkdown } from '../core/interview';
import type { CreativeContext, Strategy } from '../types/creative';
import { db } from '../db/database';

type Seed = Pick<
  Strategy,
  'kind' | 'name' | 'rules' | 'avoid' | 'kbId' | 'kbRevision' | 'sourceAnalysisId'
>;
type Props = { ctx: CreativeContext };
const lines = (s: string) =>
  s
    .split('\n')
    .map((t) => t.trim())
    .filter(Boolean);
export function StrategyEditor({
  ctx,
  seed,
  onSaved,
}: Props & { seed: Seed; onSaved?: (s: Strategy) => void }) {
  const scope = currentScope();
  const [name, setName] = useState(seed.name),
    [rules, setRules] = useState(seed.rules.join('\n')),
    [avoid, setAvoid] = useState(seed.avoid.join('\n'));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState('');
  const value = { name: name.trim(), rules: lines(rules), avoid: lines(avoid) };
  const fingerprint = JSON.stringify(value);
  useEffect(
    () =>
      registerLeaveGuard(
        () =>
          fingerprint === saved ||
          (name === seed.name && rules === seed.rules.join('\n') && avoid === seed.avoid.join('\n')) ||
          confirm('规则尚未保存，放弃并切换？'),
      ),
    [fingerprint, saved, seed],
  );
  async function save() {
    if (!ctx.enabled || ctx.busy || saving) return;
    if (!value.name || !value.rules.length) return ctx.toast('请补充名称和规则');
    if (/\bL\s*[23]|私有管理库|sk-[\w-]{12,}/i.test(fingerprint))
      return ctx.toast('规则含受限标记，请移除敏感内容');
    if (!confirm('确认已审核这些规则，可用于公开创作？保存后需在创作时主动选择。')) return;
    setSaving(true);
    try {
      const row: Strategy = {
        ...seed,
        ...value,
        ...baseRow(ctx.mode),
        revision: 1,
        isEnabled: true,
      };
      await commit(scope, [db.writingStrategies, db.knowledgeBases, db.contentAnalyses], async () => {
        if (row.sourceAnalysisId) {
          const source = await db.contentAnalyses.get(row.sourceAnalysisId);
          if (!source || !belongs(source, ctx.mode)) throw Error('原作品已变化');
        }
        if (row.kbId) {
          const kb = await db.knowledgeBases.get(row.kbId);
          if (kb?.workspaceId !== scope.workspaceId || !kb.reviewed || kb.updatedAt !== row.kbRevision)
            throw Error('档案已变化，请重新审核');
        }
        await db.writingStrategies.add(row);
      });
      setSaved(fingerprint);
      await ctx.refresh();
      assertCurrent(scope);
      onSaved?.(row);
      ctx.toast('策略已保存，可在创作时选用');
    } catch (e) {
      ctx.toast((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="panel stack">
      <h3>审核创作策略</h3>
      <label>
        名称
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        表达与方法 · 每行一条
        <textarea rows={5} value={rules} onChange={(e) => setRules(e.target.value)} />
      </label>
      <label>
        禁用项与不适用场景
        <textarea rows={2} value={avoid} onChange={(e) => setAvoid(e.target.value)} />
      </label>
      <div className="row">
        <button
          className="primary"
          disabled={saving || ctx.busy || !ctx.enabled || saved === fingerprint}
          onClick={save}
        >
          {saved === fingerprint ? '已保存' : '保存为策略'}
        </button>
        {seed.kind === 'PERSONAL_STYLE' && (
          <button className="secondary" onClick={() => ctx.exportMd('SKILL', skillMarkdown(value))}>
            导出 SKILL.md
          </button>
        )}
      </div>
    </section>
  );
}
function old(s: Strategy, ctx: CreativeContext) {
  return s.kbId && (s.kbId !== ctx.kb?.id || s.kbRevision !== ctx.kb.updatedAt);
}
export function StrategyPicker({
  ctx,
  value,
  onChange,
}: Props & { value: string[]; onChange: (ids: string[]) => void }) {
  const items = ctx.rows.writingStrategies.filter((x) => x.isEnabled && belongs(x, ctx.mode));
  if (!items.length) return null;
  return (
    <details className="strategy-picker">
      <summary>创作策略 · 已选 {value.length} / 2</summary>
      {items.map((s) => (
        <label key={s.id}>
          <input
            type="checkbox"
            checked={value.includes(s.id)}
            disabled={
              ctx.busy ||
              (!value.includes(s.id) && !!old(s, ctx)) ||
              (value.length >= 2 && !value.includes(s.id))
            }
            onChange={(e) => {
              onChange(e.target.checked ? [...value, s.id] : value.filter((id) => id !== s.id));
            }}
          />
          {s.name}
          {old(s, ctx) ? ' · 旧版，请挂载对应档案或重新提炼' : ''}
        </label>
      ))}
    </details>
  );
}
export function Strategies({ ctx }: Props) {
  const scope = currentScope();
  const [editing, setEditing] = useState('');
  return (
    <div className="stack">
      <h1>创作策略</h1>
      {!ctx.rows.writingStrategies.length && (
        <section className="panel stack">
          <h3>还没有保存策略</h3>
          <div className="row">
            {ctx.mode === 'PERSONAL' && (
              <button className="primary" onClick={() => ctx.go('interview')}>
                从个人访谈提炼
              </button>
            )}
            <button className="secondary" onClick={() => ctx.go('analysis')}>
              拆解作品
            </button>
          </div>
        </section>
      )}
      {ctx.rows.writingStrategies.map((s) => (
        <section key={s.id} className="panel stack">
          <small>
            {s.kind === 'PERSONAL_STYLE' ? '个人表达 Skill' : '内容方法'}{' '}
            {s.kbRevision ? ' · 档案 ' + new Date(s.kbRevision).toLocaleString() : ''}{' '}
            {old(s, ctx) && '（其他版本）'}
          </small>
          <h3>{s.name}</h3>
          <div>
            {s.rules.map((r, i) => (
              <p key={i}>
                {i + 1}. {r}
              </p>
            ))}
          </div>
          {!!s.avoid.length && <p>避免使用　{s.avoid.join('；')}</p>}
          <div className="row">
            <button
              className="secondary"
              disabled={!ctx.enabled}
              onClick={async () => {
                try {
                  await commit(scope, [db.writingStrategies], async () => {
                    const stored = await db.writingStrategies.get(s.id);
                    if (!stored || !belongs(stored, ctx.mode) || stored.revision !== s.revision)
                      throw Error('策略已变化');
                    await db.writingStrategies.update(s.id, {
                      isEnabled: !s.isEnabled,
                      updatedAt: Date.now(),
                      revision: s.revision + 1,
                    });
                  });
                  await ctx.refresh();
                } catch (e) {
                  ctx.toast((e as Error).message);
                }
              }}
            >
              {s.isEnabled ? '停用' : '启用'}
            </button>
            <button className="secondary" onClick={() => setEditing(editing === s.id ? '' : s.id)}>
              编辑为新策略
            </button>
            {s.kind === 'PERSONAL_STYLE' && (
              <button className="secondary" onClick={() => ctx.exportMd('SKILL', skillMarkdown(s))}>
                导出 SKILL.md
              </button>
            )}
          </div>
          {editing === s.id && <StrategyEditor ctx={ctx} seed={s} onSaved={() => setEditing('')} />}
        </section>
      ))}
    </div>
  );
}

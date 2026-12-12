import { useState } from 'react';
import { db } from '../db/database';
import { baseRow, belongs, platformNames } from '../core/creative';
import type { CreativeContext, Topic } from '../types/creative';
import type { InspirationItem, ContentPlatformMode } from '../types/workbench';
import { AddToPlan } from './Planning';
import { StrategyPicker } from './Strategies';

export function Topics({ ctx, ideas }: { ctx: CreativeContext; ideas: InspirationItem[] }) {
  const [platformMode, setPlatform] = useState<ContentPlatformMode>('MOMENTS');
  const [goal, setGoal] = useState('专业观点'),
    [brief, setBrief] = useState(''),
    [error, setError] = useState('');
  const [strategyIds, setIds] = useState<string[]>([]);
  const [useSources, setSources] = useState(!!ctx.selected.length);
  const sources = ctx.rows.sourceItems.filter((s) => s.isSaved || ctx.selected.includes(s.id));
  const list = ctx.rows.topicItems.filter((t) => t.status !== 'ARCHIVED');
  const generate = async () => {
    setError('');
    const sourceIds = useSources ? ctx.selected : [];
    const input = { platformMode, goal, sourceIds, strategyIds, userBrief: brief.trim() };
    try {
      const { topics } = await ctx.run('topicGenerate', input);
      const records: Topic[] = topics.map((item: Topic) => ({
        ...item,
        ...baseRow(ctx.mode),
        goal,
        strategyIds,
        kbId: ctx.kb?.id,
        kbRevision: ctx.kb?.updatedAt,
        status: 'NEW',
      }));
      await db.transaction(
        'rw',
        [db.topicItems, db.sourceItems, db.writingStrategies],
        async () => {
          for (const id of sourceIds) {
            const s = await db.sourceItems.get(id);
            if (
              !s ||
              !belongs(s, ctx.mode) ||
              sources.find((x) => x.id === id)?.updatedAt !== s.updatedAt
            )
              throw Error('素材已变化，请重新选择');
          }
          for (const id of strategyIds) {
            const s = await db.writingStrategies.get(id);
            if (
              !s?.isEnabled ||
              !belongs(s, ctx.mode) ||
              s.revision !== ctx.rows.writingStrategies.find((x) => x.id === id)?.revision
            )
              throw Error('策略已变化，请重新选择');
          }
          await db.topicItems
            .where('workspaceId')
            .equals(records[0].workspaceId)
            .filter((t) => t.status === 'NEW' && !t.sessionId && belongs(t, ctx.mode))
            .modify({ status: 'ARCHIVED' });
          await db.topicItems.bulkAdd(records);
        },
      );
      await ctx.refresh();
      ctx.toast('已生成 5 个选题，发布前请核实素材');
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="stack">
      <h1>智能选题</h1>
      <section className="panel stack">
        <div className="row">
          <button className={useSources ? 'primary' : 'secondary'} onClick={() => setSources(true)}>
            基于热点 / 素材
          </button>
          <button
            className={!useSources ? 'primary' : 'secondary'}
            onClick={() => setSources(false)}
          >
            基于知识库
          </button>
          <small>
            {ctx.kb
              ? '已挂载 · ' + ctx.kb.name
              : '未挂载' +
                (ctx.mode === 'PERSONAL' ? '个人' : '企业') +
                '知识库，当前仅依据输入生成'}
          </small>
        </div>
        {useSources && (
          <div className="source-list">
            <div className="row">
              <strong>已选 {ctx.selected.length} / 5</strong>
              <button className="secondary" onClick={() => ctx.go('discovery')}>
                选择或添加素材
              </button>
            </div>
            {sources.map((s) => (
              <label className="row" key={s.id}>
                <input
                  type="checkbox"
                  disabled={ctx.selected.length >= 5 && !ctx.selected.includes(s.id)}
                  checked={ctx.selected.includes(s.id)}
                  onChange={(e) =>
                    ctx.select(
                      e.target.checked
                        ? [...ctx.selected, s.id]
                        : ctx.selected.filter((id) => id !== s.id),
                    )
                  }
                />
                {s.title}
              </label>
            ))}
          </div>
        )}
        <div className="split">
          <label>
            发布平台
            <select
              value={platformMode}
              onChange={(e) => setPlatform(e.target.value as ContentPlatformMode)}
            >
              {Object.entries(platformNames).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            创作目的
            <select value={goal} onChange={(e) => setGoal(e.target.value)}>
              {['专业观点', '经验分享', '客户教育', '产品介绍', '个人品牌'].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
        </div>
        <label>
          本次创作要求
          <textarea
            rows={3}
            disabled={ctx.busy}
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            placeholder="写下读者的问题、希望表达的观点或一段亲身经历"
          />
        </label>
        {!!ideas.length && (
          <select
            aria-label="从灵感速记补充"
            value=""
            onChange={(e) => {
              const i = ideas.find((i) => i.id === e.target.value);
              if (i) setBrief([brief, i.text].filter(Boolean).join('\n'));
            }}
          >
            <option value="">从灵感速记补充…</option>
            {ideas.map((i) => (
              <option key={i.id} value={i.id}>
                {i.text.slice(0, 60)}
              </option>
            ))}
          </select>
        )}
        <StrategyPicker ctx={ctx} value={strategyIds} onChange={setIds} />
        <div className="row">
          <button className="primary" onClick={generate} disabled={!ctx.enabled || ctx.busy}>
            {list.length ? '重新生成 5 个选题' : '生成 5 个选题'}
          </button>
          <small>重新生成会保留收藏与已开始的选题</small>
        </div>
        {error && <p role="alert">{error}</p>}
      </section>
      <h2>选题清单 · {list.length}</h2>
      {!list.length && <p className="muted">填写创作要求，或从知识库和素材中寻找切入角度。</p>}
      {list.map((t) => (
        <TopicCard key={t.id} t={t} ctx={ctx} />
      ))}
    </div>
  );
}

function TopicCard({ t, ctx }: { t: Topic; ctx: CreativeContext }) {
  const [edit, setEdit] = useState<Topic | null>(null);
  const update = async (patch: Partial<Topic>) => {
    await db.topicItems.update(t.id, { ...patch, updatedAt: Date.now() });
    setEdit(null);
    await ctx.refresh();
  };
  return (
    <section className="panel stack">
      <small>
        {platformNames[t.platformMode]} · {t.goal}{' '}
        {t.kbRevision ? ' · 档案 ' + new Date(t.kbRevision).toLocaleString() : ''}{' '}
        {t.kbId && t.kbId !== ctx.kb?.id ? ' · 其他知识库版本' : ''}
      </small>
      {edit ? (
        <>
          {(['title', 'angle', 'audience', 'value', 'reason'] as const).map((k, i) => (
            <label key={k}>
              {['标题', '切入角度', '受众', '读者价值', '匹配理由'][i]}
              <input value={edit[k]} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} />
            </label>
          ))}
          <label>
            待核实，每行一项
            <textarea
              value={edit.missingFacts.join('\n')}
              onChange={(e) => setEdit({ ...edit, missingFacts: e.target.value.split('\n') })}
            />
          </label>
          <div className="row">
            <button
              className="primary"
              disabled={!edit.title.trim()}
              onClick={() => update({ ...edit, status: 'SAVED' })}
            >
              保存修改
            </button>
            <button className="secondary" onClick={() => setEdit(null)}>
              取消
            </button>
          </div>
        </>
      ) : (
        <>
          <h3>{t.title}</h3>
          <p>{t.angle}</p>
          <p>
            面向 {t.audience} · {t.value}
          </p>
          <p className="muted">匹配理由　{t.reason}</p>
          <p>待核实　{t.missingFacts.join('、') || '请自行核查事实'}</p>
          {t.sourceIds.map((id, i) => {
            const s = ctx.rows.sourceItems.find((x) => x.id === id);
            return (
              <small key={id}>
                [{i + 1}] {s?.title}{' '}
                {s?.url && (
                  <button
                    className="text-action"
                    onClick={() =>
                      window.electronAPI?.openSource(s.url!).catch((e) => ctx.toast(e.message))
                    }
                  >
                    原文
                  </button>
                )}
              </small>
            );
          })}
          <div className="row">
            <button className="primary" onClick={() => ctx.start(t)}>
              开始创作
            </button>
            <AddToPlan ctx={ctx} topic={t} />
            <button
              className="secondary"
              onClick={() => update({ status: t.status === 'SAVED' ? 'NEW' : 'SAVED' })}
            >
              {t.status === 'SAVED' ? '取消收藏' : '收藏'}
            </button>
            <button className="secondary" onClick={() => setEdit(t)}>
              修改
            </button>
            <button
              className="secondary"
              onClick={() =>
                confirm('从清单删除该选题？已关联的计划和文稿将保留。') &&
                update({ status: 'ARCHIVED' })
              }
            >
              删除
            </button>
          </div>
        </>
      )}
    </section>
  );
}

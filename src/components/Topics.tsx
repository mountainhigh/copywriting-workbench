import { currentScope, assertCurrent, registerLeaveGuard } from '../core/project';
import { archiveUnreferenced, commit, updateTopic } from '../db/creative';
import { localDay } from '../core/plans';
import { useEffect, useState } from 'react';
import { db } from '../db/database';
import { baseRow, belongs, platformNames, beginWriting } from '../core/creative';
import type { CreativeContext, Topic } from '../types/creative';
import type { InspirationItem, ContentPlatformMode } from '../types/workbench';
import { AddToPlan } from './Planning';
import { StrategyPicker } from './Strategies';

export function Topics({ ctx, ideas }: { ctx: CreativeContext; ideas: InspirationItem[] }) {
  const scope = currentScope();
  const [library, setLibrary] = useState(false);
  const [platformMode, setPlatform] = useState<ContentPlatformMode>('MOMENTS');
  const [goal, setGoal] = useState('专业观点'),
    [brief, setBrief] = useState(''),
    [error, setError] = useState('');
  const [strategyIds, setIds] = useState<string[]>([]);
  const [useSources, setSources] = useState(!!ctx.selected.length);
  const sources = ctx.rows.sourceItems.filter((s) => s.isSaved || ctx.selected.includes(s.id));
  const visible = ctx.rows.topicItems.filter((t) => belongs(t, ctx.mode) && t.status !== 'ARCHIVED' &&
    (!ctx.classroom || (t.kind !== 'IMPORTED' && !t.materialId)));
  const list = visible.filter((t) => t.kind !== 'IMPORTED' && t.kind !== 'MANUAL');
  const [generating, setGenerating] = useState(false);
  const generate = async () => {
    if (!ctx.enabled || ctx.busy || generating) return;
    setGenerating(true);
    setError('');
    const sourceIds = useSources ? ctx.selected : [];
    const input = { platformMode, goal, sourceIds, strategyIds, userBrief: brief.trim() };
    try {
      const { topics } = await ctx.run('topicGenerate', input);
      assertCurrent(scope);
      const generationBatchId = crypto.randomUUID();
      const records: Topic[] = topics.map((item: Topic) => ({
        ...item,
        ...baseRow(ctx.mode),
        kind: 'AI',
        generationBatchId,
        goal,
        strategyIds,
        kbId: ctx.kb?.id,
        kbRevision: ctx.kb?.updatedAt,
        status: 'NEW',
      }));
      await commit(
        scope,
        [
          db.topicItems,
          db.sourceItems,
          db.writingStrategies,
          db.draftAssets,
          db.sessions,
          db.planEntries,
          db.workTopics,
        ],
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
          await archiveUnreferenced(scope);
          await db.topicItems.bulkAdd(records);
        },
      );
      await ctx.refresh();
      ctx.toast('已生成 5 个选题，发布前请核实素材');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGenerating(false);
    }
  };
  return (
    <div className="stack">
      <h1>智能选题</h1>
      <div className="row">
        <button className={!library ? 'primary' : 'secondary'} onClick={() => setLibrary(false)}>
          智能候选
        </button>
        <button className={library ? 'primary' : 'secondary'} onClick={() => setLibrary(true)}>
          我的选题库
        </button>
      </div>
      {library ? (
        <TopicLibrary ctx={ctx} rows={visible} />
      ) : (
        <>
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
              <button
                className="primary"
                onClick={generate}
                disabled={!ctx.enabled || ctx.busy || generating}
              >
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
        </>
      )}
    </div>
  );
}

function TopicCard({ t, ctx, links }: { t: Topic; ctx: CreativeContext; links?: number }) {
  const scope = currentScope();
  const readOnly = ctx.busy || !ctx.enabled;
  const [edit, setEdit] = useState<Topic | null>(null);
  useEffect(
    () => registerLeaveGuard(() => !edit || confirm('选题尚未保存，放弃本次修改并切换？')),
    [edit],
  );
  const update = async (patch: Partial<Topic>) => {
    if (readOnly) return;
    try {
      await updateTopic(scope, t, patch);
      setEdit(null);
      await ctx.refresh();
    } catch (e) {
      ctx.toast((e as Error).message);
    }
  };
  return (
    <section className="panel stack">
      <small>
        {t.kind === 'IMPORTED'
          ? '导入'
          : t.kind === 'MANUAL'
            ? '手工'
            : t.kind === 'AI'
              ? '智能候选'
              : '历史选题'}
        {t.series ? ' · ' + t.series : ''} {t.externalNo ? ' · 来源编号 ' + t.externalNo : ''}
        {links !== undefined ? ' · 关联作品 ' + links + ' 篇' : ''} · {platformNames[t.platformMode]} ·{' '}
        {t.goal} {t.kbRevision ? ' · 档案 ' + new Date(t.kbRevision).toLocaleString() : ''}{' '}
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
              disabled={readOnly || !edit.title.trim()}
              onClick={() => update({ ...edit, status: 'SAVED', edited: true })}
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
          {t.tags?.length ? <small>{t.tags.join(' · ')}</small> : null}
          {t.sourceProgress && (
            <small>
              来源进度 · {t.sourceProgress} {progressMismatch(t, links ?? 0) && ' · 待核对'}
            </small>
          )}
          {!!(t.audience || t.value) && (
            <p>
              {t.audience ? '面向 ' + t.audience : ''} {t.value}
            </p>
          )}
          {t.reason && <p className="muted">匹配理由　{t.reason}</p>}
          {!!t.missingFacts.length && <p>待核实　{t.missingFacts.join('、')}</p>}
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
            <button className="primary" disabled={readOnly} onClick={() => beginWriting(ctx, t)}>
              {ctx.classroom ? '用这个选题写文案' : '开始创作'}
            </button>
            {ctx.onProjectWrite && ctx.mode === 'PERSONAL' && t.kind !== 'IMPORTED' && (
              <button
                className="secondary"
                disabled={readOnly}
                onClick={() => beginWriting(ctx, t, true)}
              >
                按项目创作
              </button>
            )}
            {!ctx.classroom && <AddToPlan ctx={ctx} topic={t} />}
            {t.kind !== 'MANUAL' && (
              <button
                className="secondary"
                disabled={readOnly}
                onClick={() => update({ status: t.status === 'SAVED' ? 'NEW' : 'SAVED' })}
              >
                {t.status === 'SAVED' ? '取消收藏' : '收藏'}
              </button>
            )}
            <button className="secondary" disabled={readOnly} onClick={() => setEdit(t)}>
              修改
            </button>
            <button
              className="secondary"
              disabled={readOnly}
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

function progressMismatch(topic: Topic, count: number) {
  return (
    !!topic.sourceProgress &&
    ((!count && /已发布|已完成|已成稿/.test(topic.sourceProgress)) ||
      (!!count && /待创作|未创作/.test(topic.sourceProgress)))
  );
}

function TopicLibrary({ ctx, rows }: { ctx: CreativeContext; rows: Topic[] }) {
  const scope = currentScope();
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [query, setQuery] = useState(''),
    [series, setSeries] = useState(''),
    [status, setStatus] = useState(''),
    [date, setDate] = useState('');
  const [title, setTitle] = useState(''),
    [angle, setAngle] = useState(''),
    [manualSeries, setManualSeries] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(
    () =>
      registerLeaveGuard(
        () => !(title || angle || manualSeries) || confirm('手工选题尚未保存，放弃并切换？'),
      ),
    [title, angle, manualSeries],
  );
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const [links, drafts] = await Promise.all([
        db.workTopics.where('workspaceId').equals(scope.workspaceId).toArray(),
        db.draftAssets
          .where('workspaceId')
          .equals(scope.workspaceId)
          .filter((d) => !d.hidden && d.entityType === ctx.mode)
          .toArray(),
      ]);
      const linked = new Map<string, Set<string>>();
      const workIds = new Set(drafts.map((d) => d.workId));
      const add = (topicId: string, workId: string) => {
        if (!linked.has(topicId)) linked.set(topicId, new Set());
        linked.get(topicId)!.add(workId);
      };
      for (const link of links)
        if (link.relation !== 'UNLINKED' && workIds.has(link.workId)) add(link.topicId, link.workId);
      for (const d of drafts)
        if (
          d.originTopicId &&
          d.workId &&
          !links.some((x) => x.workId === d.workId && x.topicId === d.originTopicId)
        )
          add(d.originTopicId, d.workId);
      assertCurrent(scope);
      if (!cancelled) setCounts(Object.fromEntries([...linked].map(([id, ids]) => [id, ids.size])));
    };
    void load().catch(() => {
      if (!cancelled) setCounts({});
    });
    return () => {
      cancelled = true;
    };
  }, [scope, ctx.mode, ctx.rows.topicItems]);
  const result = rows.filter((t) => {
    const count = counts[t.id] ?? 0;
    const matches = [t.externalNo, t.title, t.angle, t.series, ...(t.tags ?? [])]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase());
    return (
      matches &&
      (!series || series === t.series) &&
      (!date || date === localDay(new Date(t.createdAt))) &&
      (!status ||
        (status === 'linked' && count > 0) ||
        (status === 'unlinked' && !count) ||
        (status === 'verify' && (t.missingFacts.length || progressMismatch(t, count))))
    );
  });
  const add = async () => {
    if (!title.trim() || !ctx.enabled || saving || ctx.busy) return;
    setSaving(true);
    try {
      const row: Topic = {
        ...baseRow(ctx.mode),
        kind: 'MANUAL',
        title: title.trim(),
        series: manualSeries.trim(),
        angle: angle.trim(),
        goal: '经验分享',
        platformMode: 'MOMENTS',
        sourceIds: [],
        strategyIds: [],
        missingFacts: [],
        status: 'SAVED',
        audience: '',
        value: '',
        reason: '',
      };
      await commit(scope, [db.topicItems], () => db.topicItems.add(row));
      setTitle('');
      setAngle('');
      setManualSeries('');
      setQuery('');
      setSeries('');
      setDate('');
      setStatus('');
      await ctx.refresh();
      ctx.toast('已加入我的选题库');
    } catch (e) {
      ctx.toast((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <section className="panel stack">
        <div className="row">
          <input
            aria-label="检索选题"
            placeholder="编号、主题、人物或标签"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select aria-label="系列筛选" value={series} onChange={(e) => setSeries(e.target.value)}>
            <option value="">全部系列</option>
            {[...new Set(rows.map((t) => t.series).filter(Boolean))].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <select aria-label="关联筛选" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">全部状态</option>
            <option value="verify">待核对</option>
            <option value="linked">已关联作品</option>
            <option value="unlinked">未关联作品</option>
          </select>
          <input
            type="date"
            aria-label="选题创建日期"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </div>
        <details>
          <summary>手工新增选题</summary>
          <div className="row">
            <input
              aria-label="选题标题"
              placeholder="标题"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <input
              aria-label="切入角度"
              placeholder="切入角度（可选）"
              value={angle}
              onChange={(e) => setAngle(e.target.value)}
            />
            <input
              aria-label="选题系列"
              placeholder="系列（可选）"
              value={manualSeries}
              onChange={(e) => setManualSeries(e.target.value)}
            />
            <button
              className="primary"
              disabled={!ctx.enabled || ctx.busy || saving || !title.trim()}
              onClick={add}
            >
              保存选题
            </button>
          </div>
        </details>
      </section>
      <div className="row cw-between">
        <h2>选题库 · {result.length}</h2>
        {ctx.onProjectWrite && (
          <button className="secondary" onClick={() => ctx.go('project')}>
            从项目资料导入
          </button>
        )}
      </div>
      {!result.length && <p className="muted">没有匹配的选题，试试清空筛选或新增选题。</p>}
      {result.map((t) => (
        <TopicCard key={t.id} ctx={ctx} t={t} links={counts[t.id] ?? 0} />
      ))}
    </>
  );
}

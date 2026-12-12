import { useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, List } from 'lucide-react';
import { baseRow, belongs, platformNames, workspace } from '../core/creative';
import {
  checkConflicts,
  localDay,
  openSlots,
  replaceable,
  replacementIds,
  shiftDay,
  validDay,
  verifySchedule,
  weekDates,
} from '../core/plans';
import { db } from '../db/database';
import type { CreativeContext, CreationPlan, PlanEntry, Topic } from '../types/creative';
import type { ContentPlatformMode } from '../types/workbench';
import { StrategyPicker } from './Strategies';
import './Planning.css';

type Props = { ctx: CreativeContext };
type Suggestion = Pick<PlanEntry, 'title' | 'platformMode' | 'goal' | 'sourceIds'> & {
  topicId: string | null;
  slot: number;
};
type Preview = {
  suggestions: Suggestion[];
  before: PlanEntry[];
  plan: CreationPlan;
  replaceIds: string[];
  topics: Topic[];
  strategies: CreativeContext['rows']['writingStrategies'];
  kbId?: string;
  kbRevision?: number;
};

const statusNames = { TODO: '待创作', DRAFTED: '已成稿', PUBLISHED: '已发布', SKIPPED: '跳过' };
const calendarKey = (ctx: CreativeContext) => 'plan-week-' + workspace(ctx.mode);

function storedStart(ctx: CreativeContext) {
  const day = sessionStorage.getItem(calendarKey(ctx));
  return day && validDay(day) && day <= '9999-12-25' ? day : localDay();
}

function Platform({
  value,
  onChange,
  disabled,
}: {
  value: ContentPlatformMode;
  onChange: (platform: ContentPlatformMode) => void;
  disabled?: boolean;
}) {
  return (
    <label>
      平台
      <select disabled={disabled} value={value} onChange={(e) => onChange(e.target.value as ContentPlatformMode)}>
        {Object.entries(platformNames).map(([key, title]) => (
          <option key={key} value={key}>
            {title}
          </option>
        ))}
      </select>
    </label>
  );
}

function localEntries(ctx: CreativeContext) {
  return db.planEntries
    .where('workspaceId')
    .equals(workspace(ctx.mode))
    .filter((entry) => belongs(entry, ctx.mode))
    .toArray();
}

function confirmDay(ctx: CreativeContext, date: string, currentId?: string) {
  const booked = checkConflicts(ctx.rows.planEntries, date, currentId);
  return !booked.length || confirm(date + ' 已有 ' + booked.length + ' 项安排，是否保留原安排并在同日新增一项？');
}

// Check the exact conflict set shown to the user again within the transaction.
function verifyDay(ctx: CreativeContext, current: PlanEntry[], date: string, id?: string) {
  verifySchedule(checkConflicts(ctx.rows.planEntries, date, id), checkConflicts(current, date, id));
}

export function AddToPlan({ ctx, topic }: Props & { topic: Topic }) {
  const [date, setDate] = useState(localDay);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  async function add() {
    if (!ctx.enabled || saving || ctx.busy) return;
    setSaving(true);
    try {
      if (!confirmDay(ctx, date)) return;
      const { title, goal, platformMode, sourceIds, strategyIds, kbId, kbRevision } = topic;
      const plan: CreationPlan = {
        ...baseRow(ctx.mode),
        startDate: date,
        frequency: 1,
        status: 'ACTIVE',
        goal,
        platformMode,
        strategyIds,
      };
      await db.transaction(
        'rw',
        db.topicItems,
        db.creationPlans,
        db.planEntries,
        db.sourceItems,
        db.writingStrategies,
        async () => {
          const found = await db.topicItems.get(topic.id);
          if (
            !found ||
            !belongs(found, ctx.mode) ||
            found.status === 'ARCHIVED' ||
            found.updatedAt !== topic.updatedAt
          )
            throw Error('选题已变更，请重新选择');
          const sources = await db.sourceItems.bulkGet(sourceIds);
          const rules = await db.writingStrategies.bulkGet(strategyIds);
          if ([...sources, ...rules].some((item) => !item || !belongs(item, ctx.mode)))
            throw Error('素材或策略已失效，请重新选择');
          const entries = await localEntries(ctx);
          verifyDay(ctx, entries, date);
          if (entries.some((row) => row.topicId === topic.id && row.date === date))
            throw Error('该选题已在当天计划中');
          await db.creationPlans.add(plan);
          await db.planEntries.add({
            ...baseRow(ctx.mode),
            planId: plan.id,
            date,
            status: 'TODO',
            topicId: topic.id,
            title,
            goal,
            platformMode,
            sourceIds,
            strategyIds,
            kbId,
            kbRevision,
          });
        }
      );
      sessionStorage.setItem(calendarKey(ctx), date);
      await ctx.refresh();
      ctx.toast('已加入 ' + date + ' 的创作计划');
      ctx.go('plan');
    } catch (e) {
      ctx.toast((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return open ? (
    <div className="row">
      <input
        type="date"
        max="9999-12-25"
        aria-label="安排创作日期"
        value={date}
        onChange={(e) => setDate(e.target.value)}
      />
      <button className="primary" disabled={saving || !ctx.enabled || ctx.busy || !date} onClick={add}>
        确认加入
      </button>
      <button className="secondary" disabled={saving} onClick={() => setOpen(false)}>
        取消
      </button>
    </div>
  ) : (
    <button className="secondary" disabled={!ctx.enabled || ctx.busy} onClick={() => setOpen(true)}>
      加入计划
    </button>
  );
}

export function Planning({ ctx }: Props) {
  const [startDate, setStart] = useState(() => storedStart(ctx));
  const [frequency, setFrequency] = useState(3);
  const [goal, setGoal] = useState('专业影响力');
  const [preference, setPreference] = useState('');
  const [platformMode, setPlatform] = useState<ContentPlatformMode>('MOMENTS');
  const [topicIds, setTopics] = useState<string[]>([]);
  const [strategyIds, setStrategies] = useState<string[]>([]);
  const [replaceIds, setReplace] = useState<string[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [calendar, setCalendar] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const dates = weekDates(startDate);
  const entries = ctx.rows.planEntries.filter((row) => dates.includes(row.date));
  const savedTopics = ctx.rows.topicItems.filter((topic) => topic.status === 'SAVED');
  const locked = working || ctx.busy || Boolean(preview);
  const readOnly = locked || !ctx.enabled;
  const selectedEntries = entries.filter((row) => replaceable(row) && replaceIds.includes(row.id));
  const count = selectedEntries.length || frequency;
  const availableSlots = openSlots(dates, entries, replaceIds).filter(
    (slot) => !selectedEntries.length || selectedEntries.some((row) => row.date === dates[slot])
  );

  function changeWeek(date: string) {
    if (!validDay(date) || date > '9999-12-25') return;
    setReplace([]);
    setError('');
    setStart(date);
    sessionStorage.setItem(calendarKey(ctx), date);
  }

  function toggleReplace(item: PlanEntry) {
    setReplace((ids) => [
      ...ids.filter((id) => !entries.some((row) => row.id === id && row.date === item.date)),
      ...(ids.includes(item.id) ? [] : [item.id]),
    ]);
  }

  async function generate() {
    if (readOnly) return;
    setError('');
    setWorking(true);
    try {
      if (availableSlots.length < count) throw Error('本周空闲日期不足，请减少篇数或勾选待创作项进行替换');
      const inputs = {
        startDate,
        frequency: count,
        availableSlots,
        goal,
        platformMode,
        preference,
        topicIds,
        strategyIds,
      };
      const { entries: suggestions }: { entries: Suggestion[] } = await ctx.run('planGenerate', inputs);
      if (!Array.isArray(suggestions) || suggestions.some((row) => !availableSlots.includes(row.slot)))
        throw Error('模型未按可用日期返回计划，请重试');
      replacementIds(dates, suggestions, count, entries, entries, replaceIds);
      const plan: CreationPlan = {
        ...baseRow(ctx.mode),
        startDate,
        frequency: count,
        goal,
        platformMode,
        status: 'ACTIVE',
        preference,
        strategyIds,
      };
      setPreview({
        before: entries,
        plan,
        suggestions: [...suggestions].sort((a, b) => a.slot - b.slot),
        replaceIds,
        topics: savedTopics.filter((item) => topicIds.includes(item.id)),
        strategies: ctx.rows.writingStrategies.filter((item) => strategyIds.includes(item.id)),
        kbId: ctx.kb?.id,
        kbRevision: ctx.kb?.updatedAt,
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWorking(false);
    }
  }

  async function savePreview() {
    if (!ctx.enabled || working || ctx.busy || !preview) return;
    setWorking(true);
    setError('');
    try {
      const { suggestions, plan, before, replaceIds, kbId, kbRevision } = preview;
      if (!belongs(plan, ctx.mode) || kbId !== ctx.kb?.id || kbRevision !== ctx.kb?.updatedAt)
        throw Error('知识库版本已变化，请重新生成');
      await db.transaction(
        'rw',
        db.creationPlans,
        db.planEntries,
        db.topicItems,
        db.sourceItems,
        db.writingStrategies,
        async () => {
          const current = await localEntries(ctx);
          const remove = replacementIds(dates, suggestions, plan.frequency, before, current, replaceIds);
          const items: PlanEntry[] = [];
          for (const row of suggestions) {
            const topic = row.topicId ? await db.topicItems.get(row.topicId) : undefined;
            if (
              row.topicId !== null &&
              (!topic ||
                !belongs(topic, ctx.mode) ||
                topic.status !== 'SAVED' ||
                !preview.topics.some((old) => old.id === topic.id && old.updatedAt === topic.updatedAt))
            )
              throw Error('关联选题已变更，请重新选择');
            const sources = await db.sourceItems.bulkGet(row.sourceIds);
            if (
              sources.some(
                (source) => !source || !belongs(source, ctx.mode) || !topic?.sourceIds.includes(source.id)
              )
            )
              throw Error('来源已失效，请重新选择');
            items.push({
              ...baseRow(ctx.mode),
              date: dates[row.slot],
              title: row.title,
              platformMode: row.platformMode,
              goal: row.goal,
              topicId: row.topicId ?? undefined,
              sourceIds: row.sourceIds,
              strategyIds: plan.strategyIds,
              status: 'TODO',
              planId: plan.id,
              kbId,
              kbRevision,
            });
          }
          const strategies = await db.writingStrategies.bulkGet(plan.strategyIds);
          if (
            strategies.some(
              (s) =>
                !s ||
                !belongs(s, ctx.mode) ||
                !s.isEnabled ||
                !preview.strategies.some((old) => old.id === s.id && old.revision === s.revision)
            )
          )
            throw Error('策略已更改，请重新生成');
          await db.creationPlans.add(plan);
          await db.planEntries.bulkDelete(remove);
          await db.planEntries.bulkAdd(items);
        }
      );
      setPreview(null);
      setReplace([]);
      await ctx.refresh();
      ctx.toast('一周安排已保存');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="stack cw-planning">
      <div className="row">
        <h1>7 天创作计划</h1>
        <span className="muted">仅安排创作，不自动发布</span>
      </div>
      <div className="panel stack">
        <div className="cw-plan-controls">
          <label>
            起始日期
            <input
              type="date"
              max="9999-12-25"
              value={startDate}
              disabled={locked}
              onChange={(e) => changeWeek(e.target.value)}
            />
          </label>
          <label>
            {selectedEntries.length ? '本次替换' : '每周篇数'}
            <select
              value={count}
              disabled={readOnly || !!selectedEntries.length}
              onChange={(e) => setFrequency(Number(e.target.value))}
            >
              {dates.map((day, i) => (
                <option key={day} value={i + 1}>
                  {i + 1} 篇
                </option>
              ))}
            </select>
          </label>
          <Platform value={platformMode} disabled={readOnly} onChange={setPlatform} />
          <label>
            创作目标
            <select value={goal} disabled={readOnly} onChange={(e) => setGoal(e.target.value)}>
              {['专业影响力', '个人品牌', '产品推广', '客户教育', '经验分享'].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
        </div>
        <label>
          内容偏好（可选）
          <input
            value={preference}
            disabled={readOnly}
            placeholder="写下本周想讨论的主题或读者关心的问题"
            onChange={(e) => setPreference(e.target.value)}
          />
        </label>
        <fieldset className="cw-plan-options stack" disabled={readOnly}>
          <details>
            <summary>收藏选题 · 已选 {topicIds.length} 项</summary>
            {!savedTopics.length && <p className="muted">还没有收藏选题，可以直接策划常青主题。</p>}
            {savedTopics.map((topic) => (
              <label className="cw-plan-check" key={topic.id}>
                <input
                  type="checkbox"
                  disabled={topicIds.length >= 30 && !topicIds.includes(topic.id)}
                  checked={topicIds.includes(topic.id)}
                  onChange={(e) =>
                    setTopics(
                      e.target.checked ? [...topicIds, topic.id] : topicIds.filter((id) => id !== topic.id)
                    )
                  }
                />
                {topic.title}
                {topic.kbId && (topic.kbId !== ctx.kb?.id || topic.kbRevision !== ctx.kb?.updatedAt) && (
                  <span className="muted">来自其他知识库版本</span>
                )}
              </label>
            ))}
          </details>
          <StrategyPicker ctx={ctx} value={strategyIds} onChange={setStrategies} />
        </fieldset>
        <div className="row">
          <button className="primary" disabled={readOnly} onClick={generate}>
            {working ? '处理中…' : selectedEntries.length ? '重新生成所选项' : '生成一周计划'}
          </button>
          <button
            className="secondary"
            disabled={locked || startDate > '9999-12-18'}
            onClick={() => changeWeek(shiftDay(startDate, 7))}
          >
            下一周 <ChevronRight size={14} />
          </button>
          <span className="muted">
            {selectedEntries.length
              ? '仅替换勾选项，确认前不更改原计划。'
              : '仅填充空闲日期。勾选下方待创作项可单独重新生成。'}
          </span>
        </div>
        {error && <div role="alert">{error}</div>}
        {preview && (
          <div className="cw-plan-review stack">
            <h2>预览本次变更</h2>
            {preview.suggestions.map((row) => {
              const original = preview.before.find(
                (entry) => entry.date === dates[row.slot] && preview.replaceIds.includes(entry.id)
              );
              return (
                <div className="cw-preview-item" key={row.slot}>
                  <time>{dates[row.slot]}</time>
                  <div>
                    {original && <p>替换「{original.title}」</p>}
                    <strong>{row.title}</strong>
                    <p>
                      {platformNames[row.platformMode]} · {row.goal} · {origin(ctx, row)}
                    </p>
                  </div>
                </div>
              );
            })}
            <div className="row">
              <button className="primary" disabled={!ctx.enabled || working || ctx.busy} onClick={savePreview}>
                确认保存计划
              </button>
              <button
                className="secondary"
                disabled={working}
                onClick={() => {
                  setPreview(null);
                  setError('');
                }}
              >
                放弃本次变更
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="panel stack">
        <div className="row">
          <h2>创作安排</h2>
          <button
            className="secondary"
            aria-label="上一周"
            disabled={locked || startDate < '0001-01-08'}
            onClick={() => changeWeek(shiftDay(startDate, -7))}
          >
            <ChevronLeft size={14} />
          </button>
          <strong>
            {startDate} 至 {dates[6]}
          </strong>
          <button className="secondary" disabled={locked} onClick={() => changeWeek(localDay())}>
            今天
          </button>
          <button className="secondary" onClick={() => setCalendar(!calendar)}>
            {calendar ? (
              <>
                <List size={14} /> 周列表
              </>
            ) : (
              <>
                <CalendarDays size={14} /> 日历
              </>
            )}
          </button>
        </div>
        {!entries.length && (
          <div className="row">
            <span className="muted">本周还没有安排，可先从选题加入一项。</span>
            <button className="secondary" disabled={locked} onClick={() => ctx.go('topics')}>
              查看选题
            </button>
          </div>
        )}
        <div className={calendar ? 'cw-week-grid' : 'cw-week-list'}>
          {dates.map((day) => {
            const booked = entries.filter((row) => row.date === day);
            return (
              <section className="cw-day" key={day}>
                <time dateTime={day} className={day === localDay() ? 'cw-today' : ''}>
                  {day.slice(5)} · {new Date(day + 'T12:00:00').toLocaleDateString('zh-CN', { weekday: 'short' })}
                </time>
                <div>
                  {!booked.length && <span className="muted">休息日</span>}
                  {booked.map((row) => (
                    <ScheduledEntry
                      ctx={ctx}
                      key={row.id + row.updatedAt}
                      row={row}
                      locked={readOnly}
                      checked={replaceIds.includes(row.id)}
                      onToggle={() => toggleReplace(row)}
                      onChangeDate={(date) => {
                        if (!dates.includes(date)) changeWeek(date);
                      }}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function origin(ctx: CreativeContext, row: Pick<Suggestion, 'sourceIds'> & { topicId?: string | null }) {
  const sources = row.sourceIds.map(
    (id) => ctx.rows.sourceItems.find((source) => source.id === id)?.title || '来源已移除'
  );
  if (sources.length) return '来源 · ' + sources.join('、');
  if (row.topicId)
    return '选题 · ' + (ctx.rows.topicItems.find((topic) => topic.id === row.topicId)?.title || '已删除');
  return '常青主题';
}

function ScheduledEntry({
  ctx,
  row,
  locked,
  checked,
  onToggle,
  onChangeDate,
}: Props & {
  row: PlanEntry;
  locked: boolean;
  checked: boolean;
  onToggle: () => void;
  onChangeDate: (date: string) => void;
}) {
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState(row);
  const [saving, setSaving] = useState(false);
  const disabled = saving || locked;

  async function update(next: PlanEntry | null) {
    if (disabled) return;
    setSaving(true);
    try {
      if (!next && !confirm('删除这项创作安排？已保存的文稿会保留。')) return;
      if (next && (!next.title.trim() || !next.goal.trim())) throw Error('请填写标题和目标');
      if (next && row.date !== next.date && !confirmDay(ctx, next.date, row.id)) return;
      await db.transaction('rw', db.planEntries, db.sessions, db.draftAssets, async () => {
        const entries = await localEntries(ctx);
        verifySchedule(
          [row],
          entries.filter((item) => item.id === row.id)
        );
        if (next) {
          if (next.date !== row.date) verifyDay(ctx, entries, next.date, row.id);
          await db.planEntries.update(row.id, {
            title: next.title.trim(),
            date: next.date,
            platformMode: next.platformMode,
            goal: next.goal.trim(),
            status: next.status,
            updatedAt: Date.now(),
          });
        } else {
          await db.sessions
            .filter((s) => s.entityMode === ctx.mode && s.originPlanEntryId === row.id)
            .modify({ originPlanEntryId: undefined });
          await db.draftAssets
            .filter((a) => a.entityType === ctx.mode && a.originPlanEntryId === row.id)
            .modify({ originPlanEntryId: undefined });
          await db.planEntries.delete(row.id);
        }
      });
      if (checked) onToggle();
      await ctx.refresh();
      setEdit(false);
      if (next) onChangeDate(next.date);
      ctx.toast(next ? '计划已更新' : '已删除安排，文稿保留');
    } catch (e) {
      ctx.toast((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  if (edit)
    return (
      <div className="stack cw-entry">
        <label>
          标题
          <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
        </label>
        <label>
          日期
          <input
            type="date"
            max="9999-12-25"
            value={draft.date}
            onChange={(e) => setDraft({ ...draft, date: e.target.value })}
          />
        </label>
        <label>
          目标
          <input value={draft.goal} onChange={(e) => setDraft({ ...draft, goal: e.target.value })} />
        </label>
        <Platform
          value={draft.platformMode}
          disabled={disabled}
          onChange={(v) => setDraft({ ...draft, platformMode: v })}
        />
        <div className="row">
          <button className="primary" disabled={disabled} onClick={() => update(draft)}>
            保存修改
          </button>
          <button
            className="secondary"
            disabled={saving}
            onClick={() => {
              setEdit(false);
              setDraft(row);
            }}
          >
            取消
          </button>
        </div>
      </div>
    );

  return (
    <div className="cw-entry">
      <div className="cw-entry-info">
        <strong>{row.title}</strong>
        <p>
          {platformNames[row.platformMode]} · {row.goal} · {origin(ctx, row)}
        </p>
        {row.draftAssetId && (
          <button className="secondary" onClick={() => ctx.go('library')}>
            已关联文稿 · 查看文稿库
          </button>
        )}
      </div>
      <div className="row">
        {replaceable(row) && (
          <label className="cw-plan-check">
            <input type="checkbox" disabled={disabled} checked={checked} onChange={onToggle} /> 替换
          </label>
        )}
        <select
          aria-label="创作状态"
          disabled={disabled}
          value={row.status}
          onChange={(e) => update({ ...row, status: e.target.value as PlanEntry['status'] })}
        >
          {Object.entries(statusNames).map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
        <button className="primary" disabled={disabled} onClick={() => ctx.start(row)}>
          开始创作
        </button>
        <button className="secondary" disabled={disabled} onClick={() => setEdit(true)}>
          编辑
        </button>
        <button className="secondary" disabled={disabled} onClick={() => update(null)}>
          删除
        </button>
      </div>
    </div>
  );
}

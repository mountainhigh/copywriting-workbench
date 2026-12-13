import { useEffect, useRef, useState } from 'react';
import { BookOpenCheck, CheckCircle2, Circle, LockKeyhole, Pause, Sparkles } from 'lucide-react';
import type { CreativeContext } from '../types/creative';
import { currentScope, assertCurrent, registerLeaveGuard } from '../core/project';
import { commit, trackCreativeWrite } from '../db/creative';
import { baseRow, belongs } from '../core/creative';
import {
  answerTitle,
  approvedAnswers,
  dnaLabels,
  editAnswer,
  initialAnswers,
  privateMarkdown,
  publicMarkdown,
  questions,
  styleFromAnswers,
  type InterviewAnswer,
  type InterviewRecord,
  type OrganizedProfile,
  type StyleDraft,
} from '../core/interview';
import { db } from '../db/database';
import { StrategyEditor } from './Strategies';
import './Interview.css';

const stamp = (time: number) => new Date(time).toLocaleString('zh-CN', { hour12: false });
const progress = (record: InterviewRecord) => record.answers.filter((a) => a.text.trim()).length;

function Suggestions({
  profile,
  apply,
}: {
  profile: OrganizedProfile;
  apply: (questionId: string, value: string) => void;
}) {
  const options = [
    ...Object.entries(profile.profile).map(([id, text]) => [
      id,
      dnaLabels[id as keyof typeof dnaLabels],
      text,
    ]),
    ...profile.facts.map((text, index) => ['fact' + index, '事实', text]),
    ...profile.preferences.map((text, index) => ['preference' + index, '偏好', text]),
  ].filter(([, , text]) => text.trim());
  return (
    <details open className="panel">
      <summary>AI 整理建议 · 逐条核实后采用</summary>
      <p className="muted">采用后替换对应的审核内容，需再次勾选才能公开。访谈原回答仍留在本机。</p>
      {options.map(([id, title, text]) => (
        <div className="row iv-line" key={id}>
          <b>{title}</b>
          <span>{text}</span>
          <button className="secondary" onClick={() => apply(id, text)}>
            采用
          </button>
        </div>
      ))}
      {!!profile.missing.length && <p>待验证或补充 · {profile.missing.join('、')}</p>}
    </details>
  );
}

export function Interview({ ctx }: { ctx: CreativeContext }) {
  const scope = currentScope();
  const [record, setRecord] = useState<InterviewRecord>();
  const [style, setStyle] = useState<StyleDraft>();
  const [pending, setPending] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const writing = useRef(Promise.resolve());
  const persisted = useRef(new Map<string, number>());
  useEffect(
    () => registerLeaveGuard(() => !saveError || confirm('访谈尚未保存成功，放弃未保存的修改并切换？')),
    [saveError],
  );
  const locked = useRef(false);
  const noEdit = !ctx.enabled || ctx.busy || pending;
  const personal = ctx.kb?.entityType === 'PERSONAL' && ctx.kb.reviewed ? ctx.kb : undefined;
  if (ctx.mode !== 'PERSONAL') return null;

  // 每次输入即排队写入。同一条记录先完成本地保存，才允许启动基于版本的操作。
  function save(value: InterviewRecord) {
    assertCurrent(scope);
    const next = {
      ...value,
      revision: value.reviewRevision + 1,
      updatedAt: Date.now(),
      reviewRevision: value.reviewRevision + 1,
    };
    setRecord(next);
    if (!persisted.current.has(value.id)) persisted.current.set(value.id, value.reviewRevision);
    writing.current = trackCreativeWrite(
      writing.current
        .catch(() => undefined)
        .then(async () => {
          await commit(scope, [db.kbInterviews], async () => {
            const previous = await db.kbInterviews.get(next.id);
            const expected = persisted.current.get(value.id);
            if (
              !ctx.enabled ||
              !belongs(next, 'PERSONAL') ||
              (previous && (!belongs(previous, 'PERSONAL') || previous.reviewRevision !== expected)) ||
              (!previous && expected !== 0)
            )
              throw Error('访谈版本已更改，请重新打开');
            await db.kbInterviews.put(next);
          });
          persisted.current.set(next.id, next.reviewRevision);
        }),
    );
    void writing.current.then(
      () => setSaveError(false),
      () => setSaveError(true),
    );
    return writing.current;
  }

  async function perform(task: () => Promise<void>) {
    if (locked.current || ctx.busy) return;
    locked.current = true;
    setPending(true);
    try {
      await writing.current;
      assertCurrent(scope);
      await task();
    } catch (error) {
      ctx.toast((error as Error).message || '操作失败，当前内容已保留。');
    } finally {
      setPending(false);
      locked.current = false;
    }
  }

  function start(supplement = false) {
    void perform(async () => {
      const base = supplement ? personal : undefined;
      await save({
        ...baseRow('PERSONAL'),
        step: 0,
        status: 'DRAFT',
        answers: initialAnswers(base),
        followups: [],
        followupCount: 0,
        reviewRevision: 0,
        baseRevision: base?.updatedAt,
        baseKbId: base?.id,
      });
    });
  }

  function exportLocal(value: InterviewRecord) {
    if (confirm('完整档案包含未公开的原始回答，请仅在本机妥善保存，不可直接挂载。继续导出吗？'))
      void ctx.exportMd('完整访谈档案-仅本地', privateMarkdown(value));
  }

  if (!record)
    return (
      <div className="stack iv">
        <section className="panel iv-start">
          <BookOpenCheck size={26} />
          <h2>建立个人创作档案</h2>
          <p>通过 8 个问题梳理你的定位、经历和表达习惯。可跳过、暂停或重新回答，断网也能完成。</p>
          <p className="muted">
            访谈先保存在本机。只有审核时明确允许的内容，才可进入公开版知识库和模型请求。
          </p>
          <div className="row">
            <button className="primary" disabled={noEdit} onClick={() => start()}>
              新建档案
            </button>
            <button className="secondary" disabled={noEdit || !personal} onClick={() => start(true)}>
              从现有个人知识库补充
            </button>
            <span className="muted">
              {personal
                ? '当前挂载 · ' + personal.name
                : '补充前，请先在文案台挂载已审核的个人知识库。'}
            </span>
          </div>
        </section>
        <section className="panel">
          <h3>本机访谈记录</h3>
          {!ctx.rows.kbInterviews.length && <p className="muted">还没有访谈记录。</p>}
          {ctx.rows.kbInterviews
            .filter((r) => belongs(r, 'PERSONAL'))
            .map((r) => (
              <div className="row iv-line" key={r.id}>
                <b>
                  {r.status === 'COMPLETE' ? '已建档' : r.status === 'REVIEW' ? '待审核' : '访谈中'}
                </b>
                <span>
                  {stamp(r.updatedAt)} · 已填写 {progress(r)} 项
                  {r.kbId === personal?.id && r.kbId ? ' · 当前挂载' : ''}
                </span>
                <button
                  className="secondary"
                  disabled={pending || ctx.busy}
                  onClick={() => setRecord(r)}
                >
                  {r.status === 'COMPLETE'
                    ? '查看档案与 Skill'
                    : r.status === 'REVIEW'
                      ? '继续审核'
                      : '继续访谈'}
                </button>
                <button className="secondary" onClick={() => exportLocal(r)}>
                  导出完整档案
                </button>
              </div>
            ))}
        </section>
      </div>
    );

  const current = record;
  const completed = current.status === 'COMPLETE';
  const allowed = approvedAnswers(current.answers);
  const markdown = publicMarkdown(current.answers);
  const steps = [
    ...questions,
    ...current.followups.map((item, i) => ['followup' + (i + 1), '补充题 ' + (i + 1), item.question]),
  ];
  const [qid, section, question] = steps[current.step];
  const answer = current.answers.find((a) => a.questionId === qid)!;
  const last = current.step === steps.length - 1;
  const canGenerate = !noEdit && !!allowed.length;

  function patch(changes: Partial<InterviewRecord>) {
    if (!noEdit && !completed) void save({ ...current, ...changes });
  }
  function replaceAnswer(value: InterviewAnswer) {
    const answers = current.answers.slice();
    const index = answers.findIndex((a) => a.questionId === value.questionId);
    if (index < 0) answers.push(value);
    else answers[index] = value;
    patch({ answers });
  }
  function back() {
    void perform(async () => {
      await ctx.refresh();
      setRecord(undefined);
      setStyle(undefined);
    });
  }
  function ai(task: 'interviewOrganize' | 'interviewFollowup' | 'styleBuild') {
    void perform(async () => {
      const input = { interviewId: current.id, revision: current.reviewRevision };
      const result = await ctx.run(task, input);
      assertCurrent(scope);
      if (!result) return;
      if (task === 'interviewOrganize') await save({ ...current, suggestions: result });
      else if (task === 'styleBuild') setStyle(result);
      else if (result.done) ctx.toast('现有回答已足够，可直接审核。');
      else if (current.followupCount < 3) {
        const followupCount = current.followupCount + 1;
        await save({
          ...current,
          followupCount,
          status: 'DRAFT',
          step: steps.length,
          followups: [...current.followups, { question: result.question, reason: result.reason }],
          answers: [...current.answers, editAnswer('followup' + followupCount, '')],
        });
      }
    });
  }
  function mount() {
    void perform(async () => {
      const name = '个人创作档案-' + stamp(Date.now()).replace(/[/: ]/g, '-') + '.md';
      const saved = await ctx.mount({ name, text: markdown });
      await save({ ...current, status: 'COMPLETE', kbId: saved.id, kbRevision: saved.updatedAt });
      await ctx.refresh();
      ctx.toast('公开版已挂载。可继续设置表达规则或策划选题。');
    });
  }

  function reviewField(item: InterviewAnswer) {
    const { questionId: id, text } = item;
    const checked = allowed.some((a) => a.questionId === id);
    return (
      <div className="iv-field" key={id}>
        <div className="row">
          <b>{answerTitle(id, current)}</b>
          {id !== 'private' ? (
            <label>
              <input
                type="checkbox"
                disabled={!text.trim()}
                checked={checked}
                onChange={(e) =>
                  replaceAnswer({
                    ...item,
                    confirmed: e.target.checked,
                    visibility: e.target.checked ? 'APPROVED_EXTERNAL' : 'LOCAL_ONLY',
                  })
                }
              />
              允许外发用于创作
            </label>
          ) : (
            <LockKeyhole size={13} />
          )}
          {!checked && <small>{text.trim() ? '仅本地' : '待补充'}</small>}
          {text && (
            <button
              className="iv-link"
              onClick={() => {
                if (confirm('将删除本条回答及其本地原文，确定继续吗？'))
                  replaceAnswer(editAnswer(id, ''));
              }}
            >
              删除
            </button>
          )}
        </div>
        <textarea
          aria-label={answerTitle(id, current)}
          rows={2}
          value={text}
          placeholder={
            id === 'forbiddenRules' ? '仅填写可以告诉模型的禁用说法，不要写入私密细节' : '待补充'
          }
          onChange={(e) => replaceAnswer(editAnswer(id, e.target.value, item.recorded ?? text))}
        />
        {item.recorded && item.recorded !== text && (
          <details>
            <summary>查看访谈原回答 · 仅本地</summary>
            <p>{item.recorded}</p>
          </details>
        )}
      </div>
    );
  }

  const fields = current.answers.filter((a) => a.questionId !== 'private');
  const preference = (id: string) =>
    ['goal', 'toneAndStyle', 'forbiddenRules', 'examples'].includes(id) || id.startsWith('preference');
  const sections = [
    { title: '事实与经历', items: fields.filter((a) => !preference(a.questionId)) },
    { title: '表达偏好', items: fields.filter((a) => preference(a.questionId)) },
    {
      title: '公开边界 · 永不外发',
      items: current.answers.filter((a) => a.questionId === 'private'),
    },
  ];
  return (
    <div className="iv stack">
      <div className="row iv-top">
        <b>{completed ? '已建档 · ' + stamp(current.updatedAt) : '个人档案访谈'}</b>
        {current.baseRevision && (
          <span className="muted">补充自 {stamp(current.baseRevision)} 版本</span>
        )}
        <span className="muted">
          {saveError ? '本机保存失败，请重试或导出完整档案。' : '本机自动保存'}
        </span>
        {saveError && (
          <button className="secondary" onClick={() => void save(current)}>
            重试保存
          </button>
        )}
        <button className="secondary" disabled={pending || ctx.busy} onClick={back}>
          <Pause size={13} /> {completed ? '返回记录' : '暂停访谈'}
        </button>
        <button className="secondary" onClick={() => exportLocal(current)}>
          导出完整档案
        </button>
      </div>
      {current.status === 'DRAFT' && (
        <fieldset className="iv-steps" disabled={noEdit}>
          <nav className="panel" aria-label="章节进度">
            <h3>章节进度</h3>
            {steps.map(([id, label], index) => (
              <button
                key={id}
                aria-current={current.step === index ? 'step' : undefined}
                onClick={() => patch({ step: index })}
              >
                {current.answers.find((a) => a.questionId === id)?.text.trim() ? (
                  <CheckCircle2 size={15} />
                ) : (
                  <Circle size={15} />
                )}
                {label}
              </button>
            ))}
          </nav>
          <section className="panel iv-question">
            <div className="row">
              <b>{section}</b>
              <span className="muted">
                第 {current.step + 1} / {steps.length} 题
              </span>
            </div>
            <progress max={steps.length} value={current.step + 1} />
            <h2>{question}</h2>
            {current.step >= questions.length && (
              <p>{current.followups[current.step - questions.length].reason}</p>
            )}
            <textarea
              key={qid}
              aria-label="访谈回答"
              placeholder="用自己的话回答，稍后可以编辑"
              rows={8}
              value={answer.text}
              onChange={(e) => replaceAnswer(editAnswer(qid, e.target.value, e.target.value))}
            />
            <p className="muted">
              {qid === 'private'
                ? '此题锁定为仅本地。请只写信息类别，不要填写密钥、证件号等敏感内容。'
                : '默认仅本地。结束访谈后，可逐条选择允许外发的内容。'}
            </p>
            <div className="row">
              <button
                className="secondary"
                disabled={!current.step}
                onClick={() => patch({ step: current.step - 1 })}
              >
                上一题
              </button>
              <button
                className="primary"
                onClick={() => patch(last ? { status: 'REVIEW' } : { step: current.step + 1 })}
              >
                {last ? '进入审核' : '保存并继续'}
              </button>
              <button
                className="iv-link"
                onClick={() => patch(last ? { status: 'REVIEW' } : { step: current.step + 1 })}
              >
                跳过
              </button>
              {!last && (
                <button className="iv-link" onClick={() => patch({ status: 'REVIEW' })}>
                  结束并审核
                </button>
              )}
            </div>
          </section>
          <section className="panel iv-summary">
            <h3>档案摘要</h3>
            {steps.map(([id, title]) => {
              const item = current.answers.find((a) => a.questionId === id);
              return (
                <div key={id}>
                  <b>{title}</b>
                  <small>
                    {allowed.some((a) => a.questionId === id)
                      ? '已确认'
                      : item?.text.trim()
                        ? '仅本地'
                        : '待补充'}
                  </small>
                  {id !== 'private' && item?.text && <p>{item.text.slice(0, 90)}</p>}
                </div>
              );
            })}
          </section>
        </fieldset>
      )}
      {current.status === 'REVIEW' && (
        <fieldset className="iv-review" disabled={noEdit}>
          <div className="stack">
            <section className="panel">
              <h2>审核个人知识库</h2>
              <p className="muted">
                请核实每条信息。修改后需重新勾选，仅勾选的内容用于挂载、AI 追问或整理。
              </p>
              {fields.some((a) => !a.text.trim()) && (
                <p>
                  待验证与补充 ·{' '}
                  {fields
                    .filter((a) => !a.text.trim())
                    .map((a) => answerTitle(a.questionId, current))
                    .join('、')}
                </p>
              )}
              <div className="row">
                <button className="secondary" onClick={() => patch({ status: 'DRAFT' })}>
                  继续访谈
                </button>
                <button
                  className="secondary"
                  disabled={!canGenerate || current.followupCount >= 3}
                  onClick={() => ai('interviewFollowup')}
                >
                  AI 追问 · {current.followupCount}/3
                </button>
                <button
                  className="secondary"
                  disabled={!canGenerate}
                  onClick={() => ai('interviewOrganize')}
                >
                  AI 整理
                </button>
              </div>
            </section>
            {current.suggestions && (
              <Suggestions
                profile={current.suggestions}
                apply={(id, text) => {
                  const original = current.answers.find((a) => a.questionId === id);
                  replaceAnswer(editAnswer(id, text, original?.recorded ?? original?.text));
                }}
              />
            )}
            {sections
              .filter((s) => s.items.length)
              .map((s) => (
                <section key={s.title} className="panel">
                  <h3>{s.title}</h3>
                  {s.items.map(reviewField)}
                </section>
              ))}
          </div>
          <section className="panel iv-preview">
            <h3>公开版预览 · {allowed.length} 项</h3>
            <p className="muted">按本地模板实时整理。挂载会建立新版本，保留原知识库。</p>
            <pre>{markdown || '请先勾选允许外发的内容。'}</pre>
            <div className="row">
              <button className="primary" disabled={!canGenerate} onClick={mount}>
                确认并挂载公开版
              </button>
              <button
                className="secondary"
                disabled={!markdown}
                onClick={() => void ctx.exportMd('个人创作知识库', markdown)}
              >
                导出 Markdown
              </button>
            </div>
          </section>
        </fieldset>
      )}
      {completed && (
        <>
          <section className="panel">
            <h2>个人创作档案</h2>
            <p>
              {personal && current.kbId === personal.id && current.kbRevision === personal.updatedAt
                ? '当前已挂载本版本。'
                : '当前挂载版本已变化，可在文案台重新选择已有知识库。'}
            </p>
            <details>
              <summary>查看公开版 · {allowed.length} 项</summary>
              <pre>{markdown}</pre>
            </details>
            <details>
              <summary>查看完整访谈记录 · 仅本地</summary>
              <pre>{privateMarkdown(current)}</pre>
            </details>
            <div className="row">
              <button className="primary" disabled={noEdit} onClick={() => ctx.go('topics')}>
                智能选题
              </button>
              <button
                className="secondary"
                onClick={() => void ctx.exportMd('个人创作知识库', markdown)}
              >
                导出公开版
              </button>
              <button
                className="secondary"
                disabled={noEdit}
                onClick={() =>
                  void perform(async () => {
                    await save({
                      ...current,
                      ...baseRow('PERSONAL'),
                      kbId: undefined,
                      kbRevision: undefined,
                      baseKbId: current.kbId,
                      baseRevision: current.kbRevision,
                      status: 'REVIEW',
                      reviewRevision: 0,
                      suggestions: undefined,
                      answers: current.answers.map((a) => editAnswer(a.questionId, a.text, a.recorded)),
                    });
                    setStyle(undefined);
                  })
                }
              >
                补充为新版本
              </button>
            </div>
          </section>
          <section className="panel">
            <h2>个性化表达 Skill</h2>
            <p className="muted">根据本版的公开内容生成规则。检查并保存后，可在文案台和选题时选用。</p>
            <div className="row">
              <button
                className="secondary"
                disabled={!canGenerate}
                onClick={() => setStyle(styleFromAnswers(current.answers))}
              >
                本地生成表达规则
              </button>
              <button className="secondary" disabled={!canGenerate} onClick={() => ai('styleBuild')}>
                <Sparkles size={13} /> AI 提炼表达规则
              </button>
              <button className="iv-link" onClick={() => ctx.go('strategies')}>
                查看已保存策略
              </button>
            </div>
          </section>
          {style && (
            <StrategyEditor
              key={JSON.stringify(style)}
              ctx={ctx}
              seed={{
                ...style,
                kind: 'PERSONAL_STYLE',
                kbId: current.kbId,
                kbRevision: current.kbRevision,
              }}
            />
          )}
        </>
      )}
    </div>
  );
}

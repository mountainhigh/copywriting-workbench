import {
  House,
  Radio,
  Layers,
  ScanText,
  CalendarDays,
  NotebookPen,
  SlidersHorizontal,
  ArrowUpRight,
  PenLine,
} from 'lucide-react';
import type { CreativeContext, Page } from '../types/creative';
import type { DraftAsset, InspirationItem } from '../types/workbench';
import { beginWriting } from '../core/creative';
import { currentScope } from '../core/project';
import { localDay, weekDates } from '../core/plans';
import { Interview } from './Interview';
import { Discovery } from './Discovery';
import { Analysis } from './Analysis';
import { Planning } from './Planning';
import { Strategies } from './Strategies';
import { Topics } from './Topics';
import './Creative.css';

export const destinations = [
  ['home', '创作首页', House],
  ['discovery', '热点发现', Radio],
  ['topics', '智能选题', Layers],
  ['analysis', '爆款拆解', ScanText],
  ['plan', '创作计划', CalendarDays],
  ['interview', '个人访谈', NotebookPen],
  ['strategies', '创作策略', SlidersHorizontal],
] as const;

export function Creative({
  ctx,
  page,
  drafts,
  ideas,
}: {
  ctx: CreativeContext;
  page: Page;
  drafts: DraftAsset[];
  ideas: InspirationItem[];
}) {
  const personal = ctx.mode === 'PERSONAL';
  const scope = currentScope();
  drafts = drafts.filter(
    (d) => !d.hidden && d.workspaceId === scope.workspaceId && d.entityType === ctx.mode,
  );
  ideas = ideas.filter(
    (i) => i.workspaceId === scope.workspaceId && (i.entityMode ?? 'PERSONAL') === ctx.mode,
  );
  if (
    scope.entityMode !== ctx.mode ||
    Object.values(ctx.rows).some((table) =>
      table.some((row: { workspaceId: string }) => row.workspaceId !== scope.workspaceId),
    )
  )
    return null;
  const { topicItems, planEntries, sourceItems } = ctx.rows;
  const dates = weekDates(localDay());
  const todo = planEntries
    .filter((x) => x.status === 'TODO' && dates.includes(x.date))
    .sort((a, b) => a.date.localeCompare(b.date));
  const shortcuts = [
    ['discovery', '热点发现', Radio, sourceItems.filter((s) => s.isSaved).length + ' 条收藏素材'],
    [
      'topics',
      '智能选题',
      Layers,
      topicItems.filter((t) => t.status !== 'ARCHIVED' && !t.draftAssetId).length + ' 个待创作选题',
    ],
    ['plan', '创作计划', CalendarDays, '未来 7 天 · ' + todo.length + ' 项待办'],
  ] as const;
  return (
    <main className="creative-page">
      <div className="cw-wrap stack">
        <span className="eyebrow">内容创作　/　{personal ? '个人 IP' : '企业官号'}</span>
        {!ctx.enabled && (
          <p className="muted">
            {window.electronAPI
              ? '当前只读，激活后可继续创作。'
              : '静态预览 · 请在已激活的桌面客户端使用创作和搜索服务。'}
          </p>
        )}
        {page === 'home' && (
          <>
            <div className="row cw-between">
              <h1>今天，创作什么？</h1>
              <div className="row">
                {ctx.enabled && personal && ctx.onProjectWrite && (
                  <>
                    <button className="secondary" onClick={() => ctx.go('project')}>
                      关联项目资料
                    </button>
                    <button className="secondary" onClick={() => ctx.onProjectWrite?.('')}>
                      按项目创作
                    </button>
                  </>
                )}
                <button className="primary" onClick={() => ctx.go('studio')}>
                  <PenLine size={16} />
                  开始写文案
                </button>
              </div>
            </div>
            <section className="panel row cw-between cw-kb">
              <NotebookPen size={25} />
              <div>
                <h2>{ctx.kb?.name || (personal ? '建立个人知识库' : '挂载企业公开资料')}</h2>
                <p>
                  {ctx.kb
                    ? '已审核 · ' + new Date(ctx.kb.updatedAt).toLocaleString()
                    : personal
                      ? '回答 8 个问题，梳理定位、受众和表达习惯。'
                      : '在文案台导入资料并审核 L1 对外分区。'}
                </p>
              </div>
              <button className="secondary" onClick={() => ctx.go(personal ? 'interview' : 'studio')}>
                {personal ? (ctx.kb ? '查看访谈记录' : '开始访谈') : '打开文案台'}
                <ArrowUpRight size={15} />
              </button>
            </section>
            <div className="cw-grid">
              {shortcuts.map(([id, label, Icon, hint]) => (
                <button className="panel cw-tile" key={id} onClick={() => ctx.go(id)}>
                  <Icon size={21} />
                  <h3>{label}</h3>
                  <small>{hint}</small>
                </button>
              ))}
            </div>
            <div className="split">
              <section className="panel stack">
                <div className="row cw-between">
                  <h2>近期安排</h2>
                  <button className="text-action" onClick={() => ctx.go('plan')}>
                    查看计划
                  </button>
                </div>
                {todo.length ? (
                  todo.map((p) => (
                    <button
                      key={p.id}
                      className="cw-line"
                      disabled={!ctx.enabled}
                      onClick={() => beginWriting(ctx, p)}
                    >
                      <small>{p.date.slice(5)}</small>
                      {p.title}
                    </button>
                  ))
                ) : (
                  <p className="cw-empty">暂无安排，先去智能选题挑一个方向。</p>
                )}
              </section>
              <section className="panel stack">
                <div className="row cw-between">
                  <h2>近期文稿</h2>
                  <button className="text-action" onClick={() => ctx.go('library')}>
                    打开文稿库
                  </button>
                </div>
                {drafts.length ? (
                  drafts.slice(0, 5).map((d) => (
                    <div key={d.id} className="cw-line">
                      <small>{new Date(d.updatedAt).toLocaleDateString()}</small>
                      {d.title}
                    </div>
                  ))
                ) : (
                  <p className="cw-empty">在文案台保存成稿后，可在这里查看。</p>
                )}
              </section>
            </div>
            <section className="panel row cw-between">
              <div>
                <h3>拆解优秀内容</h3>
                <p className="muted">从已有作品提炼结构和写作方法，保存为下次可用的策略。</p>
              </div>
              <button className="secondary" onClick={() => ctx.go('analysis')}>
                开始拆解
              </button>
            </section>
          </>
        )}
        {page === 'interview' && personal && (
          <>
            <h1>个人知识库访谈</h1>
            <Interview ctx={ctx} />
          </>
        )}
        {page === 'discovery' && (
          <>
            <h1>热点发现</h1>
            <Discovery ctx={ctx} />
          </>
        )}
        {page === 'topics' && <Topics ctx={ctx} ideas={ideas} />}
        {page === 'analysis' && <Analysis ctx={ctx} />}
        {page === 'plan' && <Planning ctx={ctx} />}
        {page === 'strategies' && <Strategies ctx={ctx} />}
      </div>
    </main>
  );
}

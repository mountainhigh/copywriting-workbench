import { currentScope, assertCurrent, registerLeaveGuard } from '../core/project';
import { commit } from '../db/creative';
import { useEffect, useState } from 'react';
import { FileUp, ListChecks } from 'lucide-react';
import { baseRow } from '../core/creative';
import { checkArticle, methodFromAnalysis } from '../core/plans';
import { safeUrl } from '../core/sources';
import { db } from '../db/database';
import type { ContentAnalysis, CreativeContext, Strategy } from '../types/creative';
import { StrategyEditor } from './Strategies';
import './Planning.css';

export function Analysis({ ctx }: { ctx: CreativeContext }) {
  const scope = currentScope();
  const [inputTitle, setTitle] = useState('');
  const [inputText, setText] = useState('');
  const [inputUrl, setUrl] = useState('');
  const [userMetrics, setMetrics] = useState('');
  const [selected, setSelected] = useState<string>();
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const { contentAnalyses } = ctx.rows;
  const result = contentAnalyses.find((row) => row.id === selected) ?? contentAnalyses[0];
  useEffect(
    () =>
      registerLeaveGuard(
        () =>
          !inputText.trim() ||
          result?.inputText === inputText.trim() ||
          confirm('作品内容尚未保存，放弃并切换？'),
      ),
    [inputText, result],
  );
  const locked = !ctx.enabled || ctx.busy || working;

  async function pick() {
    if (locked) return;
    setError('');
    setWorking(true);
    try {
      const doc = await window.electronAPI?.pickDocument();
      assertCurrent(scope);
      if (!doc || (inputText.trim() && !confirm('用导入文档替换当前正文？'))) return;
      setText(doc.text);
      setTitle(doc.name.replace(/\.[^.]+$/, ''));
      setUrl('');
      setMetrics('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWorking(false);
    }
  }

  async function analyze() {
    if (locked) return;
    setError('');
    setWorking(true);
    try {
      const article = checkArticle(inputText);
      const url = inputUrl.trim() ? safeUrl(inputUrl.trim()) : '';
      if (url === null) throw Error('请填写有效的 HTTP 或 HTTPS 来源链接');
      const inputs = {
        inputTitle: inputTitle.trim(),
        inputText: article,
        inputUrl: url,
        userMetrics: userMetrics.trim(),
      };
      const output = await ctx.run('contentAnalyze', inputs);
      assertCurrent(scope);
      const row: ContentAnalysis = {
        ...baseRow(ctx.mode),
        ...inputs,
        status: 'ANALYZED',
        sections: output.sections,
        warnings: output.warnings,
        reuseRules: output.reuseRules,
        avoid: output.avoid,
      };
      await commit(scope, [db.contentAnalyses], () => db.contentAnalyses.add(row));
      setSelected(row.id);
      await ctx.refresh();
      ctx.toast('拆解已保存，请审核可复用的方法');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWorking(false);
    }
  }

  return (
    <>
      <h1>爆款拆解</h1>
      <p className="muted">从优秀作品中提炼可复用的创作方法。请只导入有权使用的内容。</p>
      <div className="split cw-analysis">
        <div className="panel stack">
          <div className="row">
            <h2>作品内容</h2>
            <button className="secondary" disabled={locked} onClick={pick}>
              <FileUp size={15} /> 导入 MD / TXT / DOCX
            </button>
          </div>
          <label>
            标题（可选）
            <input value={inputTitle} disabled={locked} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label>
            正文
            <textarea
              rows={12}
              placeholder="粘贴文章、朋友圈或口播稿"
              value={inputText}
              disabled={locked}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <label>
            来源链接（可选）
            <input
              type="url"
              placeholder="只做记录，不自动抓取"
              value={inputUrl}
              disabled={locked}
              onChange={(e) => setUrl(e.target.value)}
            />
          </label>
          <label>
            实际传播数据（可选）
            <input
              value={userMetrics}
              placeholder="填写真实阅读量、点赞量等"
              disabled={locked}
              onChange={(e) => setMetrics(e.target.value)}
            />
          </label>
          {error && <div role="alert">{error}</div>}
          <button className="primary" disabled={locked} onClick={analyze}>
            {working ? '处理中…' : '开始拆解'}
          </button>
        </div>
        <div className="stack">
          <div className="panel stack">
            <h2>结构与创作方法</h2>
            {!result ? (
              <div className="cw-analysis-empty">
                <ListChecks size={30} />
                <p>提交作品后，在这里查看拆解结果。</p>
                <small>未提供传播数据时，无法判断实际传播表现。</small>
              </div>
            ) : (
              <>
                <label>
                  拆解记录
                  <select value={result.id} onChange={(e) => setSelected(e.target.value)}>
                    {contentAnalyses.map((row) => (
                      <option key={row.id} value={row.id}>
                        {new Date(row.createdAt).toLocaleString()} ·{' '}
                        {(row.inputTitle || row.inputText).slice(0, 32)}
                      </option>
                    ))}
                  </select>
                </label>
                <details>
                  <summary>查看本次作品与数据</summary>
                  <p>{result.inputTitle}</p>
                  <div className="cw-article">{result.inputText}</div>
                  <p>{result.inputUrl}</p>
                </details>
                <p className="muted">
                  {result.userMetrics ? '用户提供数据 · ' + result.userMetrics : '传播表现未知'}
                  ，无法据此断定走红原因。
                </p>
                {result.sections.map((section, i) => (
                  <section key={i} className="cw-analysis-section">
                    <h3>{section.name}</h3>
                    <p>{section.observation}</p>
                    <p className="cw-method">{section.method}</p>
                  </section>
                ))}
                <h3>风险与适用边界</h3>
                <div>{result.warnings.join('；') || '请结合受众和使用场景复核，不照搬原文。'}</div>
              </>
            )}
          </div>
          {result && <MethodEditor key={result.id} ctx={ctx} result={result} />}
        </div>
      </div>
    </>
  );
}

function MethodEditor({ ctx, result }: { ctx: CreativeContext; result: ContentAnalysis }) {
  const scope = currentScope();
  const saved = async (strategy: Strategy) => {
    try {
      const changed = await commit(scope, [db.contentAnalyses], () =>
        db.contentAnalyses
          .where('id')
          .equals(result.id)
          .filter(
            (row) => row.workspaceId === strategy.workspaceId && row.entityMode === strategy.entityMode,
          )
          .modify({
            status: 'SAVED',
            strategyId: strategy.id,
            revision: (result.revision ?? 0) + 1,
            updatedAt: Date.now(),
          }),
      );
      if (!changed) throw Error('找不到原始拆解记录');
      await ctx.refresh();
    } catch {
      ctx.toast('策略已保存，关联拆解记录失败。可在策略列表查看。');
    }
  };

  return (
    <div className="stack">
      <p className="muted">只保留方法与禁忌，去掉原句、具体经历和未授权资料。</p>
      {result.strategyId && <span className="cw-method">该作品已提炼过策略</span>}
      <StrategyEditor ctx={ctx} seed={methodFromAnalysis(result)} onSaved={saved} />
    </div>
  );
}

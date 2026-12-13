import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import type { Scope } from '../src/core/project';
import type { AppSettings, KnowledgeBaseRecord } from '../src/types/workbench';
import {
  stages,
  type Definition,
  type Working,
  type Work,
  type Report,
  type Rule,
  type Pub,
  type Relation,
} from '../src/types/writing';
import {
  duplicates,
  ensure,
  lengthOf,
  list,
  localChecks,
  markdown,
  shape,
  spoken,
  string,
  validateDefinition,
  validateWriting,
} from '../src/core/writing';
import { safeUrl } from '../src/core/sources';
import { streamChatCompletion } from '../src/core/llmClient';
import { reader, publicGuard } from './context';
import { review } from './review';
import { store, type Mutation } from './writingStore';
import {
  assertEvidence,
  claimDigest,
  dependencies,
  find,
  fingerprint,
  instruction,
  parseResult,
  policy,
  projectInput,
  selectedTemplate,
  snapshot,
  tasks,
  usable,
  writingDigest,
  type Task,
} from './writingPolicy';

type Settings = Pick<AppSettings, 'apiBaseUrl' | 'modelName' | 'apiKey'>;
type Host = {
  handle: (channel: string, fn: (event: IpcMainInvokeEvent, ...args: any[]) => any) => void;
  window: () => BrowserWindow;
  license: () => Promise<void>;
  currentScope: () => Scope;
  approvals: () => Record<string, any>;
  saveApproval: (id: string, data: any) => Promise<void>;
  settings: () => Settings | Promise<Settings>;
  exportFile: (name: string, text: string, format: 'md' | 'docx') => Promise<boolean>;
  active: Map<string, AbortController>;
  guard: (text: string, id: string) => void;
  knowledge: () => Record<string, KnowledgeBaseRecord>;
};
const actions = {
  load: '',
  define: 'previousId definition',
  approve: 'id revision uses excerpt',
  revoke: 'id',
  extract: 'id revision excerpt',
  save: 'id parentId expectedRevision state',
  check: 'id revision',
  attest: 'id revision checkId',
  finalize: 'id revision',
  publish: 'id revision date url media duration exact',
  correct: 'id revision factId',
  remove: 'id revision',
  model: 'id revision task range hint',
  export: 'id revision format',
};
const changed = '资料、规则或项目已变化，请重新加载并审核';
const validId = (v: string) =>
  typeof v === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v) && !Object.hasOwn(Object.prototype, v);
const effective = (facts: Pub[]) =>
  facts.filter((f) => f.origin !== 'CORRECTION' && !facts.some((x) => x.supersedesId === f.id));
const modelRequests = new Set<string>();

export function registerWriting(host: Host) {
  let busy = false;
  host.handle('writing:action', async (_event, q) => {
    const scope = host.currentScope(),
      ws = scope.workspaceId;
    ensure(scope.entityMode === 'PERSONAL', '仅个人项目可使用');
    const action = q?.action as keyof typeof actions;
    ensure(Object.hasOwn(actions, action) && validId(q.requestId), '写作操作无效');
    shape(q, 'action requestId' + (actions[action] ? ' ' + actions[action] : ''));
    if ('id' in q && q.id !== '') ensure(validId(q.id));
    const signalled = !['load', 'check'].includes(action);
    if (signalled) ensure(!busy && !host.active.has(q.requestId), '已有任务正在执行');
    const ctrl = new AbortController();
    if (signalled) {
      busy = true;
      host.active.set(q.requestId, ctrl);
    }
    try {
      const required = !['load', 'check', 'export', 'revoke'].includes(action);
      function scopeCheck() {
        const current = host.currentScope();
        ensure(
          current.workspaceId === ws && current.epoch === scope.epoch && !ctrl.signal.aborted,
          '已取消或工作区已切换',
        );
      }
      async function check() {
        if (required) await host.license();
        scopeCheck();
      }
      await check();
      const web = host.window().webContents,
        opId = q.requestId;
      const { rows, receipt } = await store(web, ws, opId);
      scopeCheck();
      const digest = writingDigest(q);
      function replay(r: NonNullable<typeof receipt>) {
        ensure(r.workspaceId === ws && r.requestDigest === digest, '操作号已使用');
        return { id: r.resultIds[0], revision: r.revision, inputDigest: r.inputDigest };
      }
      if (receipt) return replay(receipt);
      const p = policy(structuredClone(host.approvals()[ws]));
      const s = snapshot(rows, p, ws);
      if (action === 'load') return s;
      const beforeApproval = writingDigest(p),
        beforeRows = writingDigest(rows);
      async function recheck() {
        await check();
        const fresh = await store(web, ws, opId);
        ensure(
          beforeRows === writingDigest(fresh.rows) &&
            beforeApproval === writingDigest(policy(host.approvals()[ws])),
          changed,
        );
        scopeCheck();
      }
      async function grant() {
        scopeCheck();
        ensure(beforeApproval === writingDigest(policy(host.approvals()[ws])), changed);
        await host.saveApproval(ws, p);
        scopeCheck();
      }
      async function confirm(title: string, data: unknown) {
        await review(host.window(), title, '仅本机记录 · 不联网', data, ctrl.signal);
        await recheck();
      }
      const now = Date.now();
      const base = () => ({
        id: randomUUID() as string,
        workspaceId: ws,
        createdAt: now,
        updatedAt: now,
        revision: 1,
      });
      async function commit(id: string, changes: Mutation[]) {
        await check();
        ensure(beforeApproval === writingDigest(policy(host.approvals()[ws])), changed);
        const draft = changes.find((x) => x.table === 'draftAssets' && x.row.id === id)?.row;
        const revision = draft?.revision,
          inputDigest = draft?.inputDigest;
        const result = await store(web, ws, opId, {
          before: rows,
          changes,
          receipt: {
            id: opId,
            workspaceId: ws,
            requestDigest: digest,
            kind: action,
            resultIds: [id],
            committedAt: now,
            revision,
            inputDigest,
          },
        });
        scopeCheck();
        if (result.receipt) return replay(result.receipt);
        return { id, revision, inputDigest };
      }
      if (action === 'revoke') {
        ensure(Object.hasOwn(p.grants, q.id), '授权已撤销');
        delete p.grants[q.id];
        for (const rule of s.currentRules) if (rule.sourceId === q.id) delete p.grants[rule.id];
        await grant();
        return;
      }
      if (action === 'define') {
        const d = q.definition as Definition;
        validateDefinition(d);
        if (d.templateId) ensure(find(s.activeRules, d.templateId).kind === 'TEMPLATE');
        const previous = q.previousId ? find(s.projectRules, q.previousId) : undefined;
        if (previous)
          ensure(
            previous.kind === d.kind && previous.field === d.field,
            '修订不可改变资料类别或档案字段',
          );
        const key = d.kind === 'PROFILE' ? 'profile-' + d.field : previous?.ruleKey || randomUUID();
        const versions = s.projectRules.filter((r) => r.ruleKey === key);
        const old = s.currentRules.find((r) => r.ruleKey === key);
        ensure(!old || old.id === previous?.id, '该字段已有版本，请基于当前版本修订');
        const source = d.sourceId ? find(s.projectMaterials, d.sourceId) : null;
        if (source) {
          usable(source);
          ensure(source.text.includes(d.excerpt), '原文片段不符');
          ensure(
            ['RULE', 'PROFILE', 'METHOD', 'REFERENCE'].includes(source.kind),
            '此来源只允许选段参考',
          );
        }
        const rule: Rule = {
          ...base(),
          ...d,
          version: 1 + Math.max(0, ...versions.map((r) => r.version)),
          ruleKey: key,
        };
        const uses =
          d.kind === 'TEMPLATE' ? (Object.keys(stages) as (keyof typeof stages)[]) : d.stages;
        if (uses.length) host.guard(d.message + '\n' + d.avoid, ws);
        await confirm('确认资料及用途', {
          原始片段: d.excerpt,
          候选: rule,
          前版: old?.version,
          允许用途: uses.map((k) => stages[k]),
        });
        await commit(rule.id, [{ table: 'projectRules', row: rule }]);
        if (old) delete p.grants[old.id];
        p.approvedRules[key] = rule.id;
        p.grants[rule.id] = {
          digest: writingDigest(rule),
          uses,
          at: now,
          excerpt: d.message,
          sourceDigest: source ? writingDigest(source) : undefined,
          origin: source ? 'directory' : 'manual',
        };
        await grant();
        return { id: rule.id };
      }
      if (action === 'approve') {
        const m = find(s.projectMaterials, q.id);
        usable(m);
        ensure(m.revision === q.revision, changed);
        list(q.uses, 5);
        string(q.excerpt, 8000);
        ensure(
          m.text.includes(q.excerpt) &&
            q.uses.length &&
            q.uses.every((k: string) => Object.hasOwn(stages, k)),
          '请选取原始片段与允许用途',
        );
        host.guard(q.excerpt, ws);
        await confirm('材料授权', {
          名称: m.title,
          版本: m.revision,
          所选片段: q.excerpt,
          允许用途: q.uses.map((k: string) => stages[k as keyof typeof stages]),
        });
        p.grants[m.id] = {
          digest: writingDigest(m),
          excerpt: q.excerpt,
          uses: q.uses as (keyof typeof stages)[],
          at: now,
        };
        await grant();
        return;
      }
      if (action === 'save') {
        const w = q.state as Working;
        const template = selectedTemplate(s, w);
        validateWriting(w, template);
        const deps = dependencies(s, w);
        const old = q.id ? find(s.draftAssets, q.id) : null;
        const parent = q.parentId ? find(s.draftAssets, q.parentId) : null;
        ensure(!(parent && old));
        if (old)
          ensure(
            old.workingState && !old.imported && !old.hidden && old.editorialState !== 'FINAL',
            '此版本不可编辑，请另建修订',
          );
        ensure((old?.revision ?? parent?.revision ?? 0) === q.expectedRevision, changed);
        const workId = old?.workId || parent?.workId || randomUUID();
        const versions = s.draftAssets.filter((r) => r.workId === workId);
        const anchor = versions.find((r) => r.revisionNo === 1);
        const revisionNo = old?.revisionNo ?? 1 + Math.max(0, ...versions.map((r) => r.revisionNo));
        const series = w.series.trim().normalize('NFC'),
          no = w.workNo.trim().normalize('NFC');
        if (anchor && (revisionNo > 1 || versions.length > 1))
          ensure(
            series === (anchor.series ?? '') && no === (anchor.workNo ?? ''),
            '请沿用作品编号和系列',
          );
        ensure(
          !no ||
            !s.draftAssets.some(
              (x) => x.workId !== workId && x.workNo === no && (x.series ?? '') === series,
            ),
          '该系列的作品编号已存在',
        );
        const draft: Work = {
          ...base(),
          ...old,
          updatedAt: now,
          workId,
          revisionNo,
          revision: (old?.revision ?? 0) + 1,
          parentDraftId: parent?.id ?? old?.parentDraftId,
          title: w.title || '未命名草稿',
          platform: w.platform,
          entityType: 'PERSONAL',
          content: w.body,
          editorialState: 'DRAFT',
          isStarred: old?.isStarred ?? false,
          status: old?.status ?? 'DRAFT',
          workNo: no || undefined,
          series,
          seriesKey: no && revisionNo === 1 ? series : undefined,
          workingState: w,
          attachments: w.attachments,
          evidence: w.claims,
          format: template,
          countPolicy: template.count?.method ?? 'NON_WHITESPACE',
          charCount: lengthOf(spoken(w), template.count?.method),
          originTopicId: w.topicIds[0],
          originPlanEntryId: w.planId || undefined,
          ruleSnapshot: deps.rules,
        };
        const changes: Mutation[] = [{ table: 'draftAssets', row: draft }];
        if (deps.plan) {
          const plan = deps.plan;
          ensure(!plan.workId || plan.workId === workId, '该计划已有作品');
          changes.push({
            table: 'planEntries',
            row: {
              ...plan,
              workId,
              draftAssetId: draft.id,
              status: plan.status === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFTED',
              updatedAt: now,
            },
          });
        }
        if (old?.originPlanEntryId)
          ensure(old.originPlanEntryId === w.planId, '已关联计划不可直接替换');
        if (parent && p.lineage[parent.id]) {
          p.lineage[draft.id] = p.lineage[parent.id];
        }
        const plans = s.planEntries.map(
          (row) =>
            (changes.find((x) => x.table === 'planEntries' && x.row.id === row.id)
              ?.row as typeof row) || row,
        );
        draft.inputDigest = fingerprint({ ...s, planEntries: plans }, draft);
        const result = await commit(draft.id, changes);
        if (parent && p.lineage[parent.id]) await grant();
        return result;
      }
      const work = action === 'extract' ? null : find(s.draftAssets, q.id);
      if (work) ensure(q.revision === (work.revision ?? 0) && !work.hidden, changed);
      if (action === 'export' && work) {
        ensure(['md', 'docx'].includes(q.format));
        const content = markdown(work);
        await confirm('另存作品', { 格式: q.format, 正文及发布材料: content });
        return host.exportFile('作品-' + work.id.slice(0, 8), content, q.format);
      }
      if ((action === 'publish' || action === 'correct') && work) {
        const facts = s.publicationFacts.filter((f) => f.workId === work.workId);
        const fact: Pub = {
          ...base(),
          workId: work.workId,
          platform: work.platform,
          origin: action === 'publish' ? 'MANUAL' : 'CORRECTION',
          recordedAt: now,
        };
        if (action === 'publish') {
          string(q.date, 10, true);
          string(q.url, 4096, true);
          string(q.media, 500, true);
          ensure(
            !q.date ||
              (/^\d{4}-\d\d-\d\d$/.test(q.date) &&
                Number.isFinite(Date.parse(q.date)) &&
                new Date(q.date).toISOString().startsWith(q.date)),
            '发布日期无效',
          );
          ensure(!q.url || safeUrl(q.url), '链接无效');
          ensure(
            typeof q.exact === 'boolean' &&
              (q.duration === null || (Number.isFinite(q.duration) && q.duration > 0)),
          );
          Object.assign(fact, {
            draftId: q.exact ? work.id : undefined,
            url: q.url || undefined,
            occurredAt: q.date || undefined,
            checkedMedia: q.media || undefined,
            actualDuration: q.duration ?? undefined,
          });
        } else fact.supersedesId = find(effective(facts), q.factId).id;
        await confirm('核对实际发布记录', {
          作品: work.title,
          记录: fact,
          说明: '仅记录事实，不执行发布操作',
        });
        const live = effective([...facts, fact]);
        const changes: Mutation[] = [{ table: 'publicationFacts', row: fact }];
        for (const d of s.draftAssets.filter((x) => x.workId === work.workId)) {
          const exact = live.some((f) => f.draftId === d.id);
          const legacy = live.some((f) => !f.draftId && f.origin === 'LEGACY');
          changes.push({
            table: 'draftAssets',
            row: {
              ...d,
              publicationState: exact ? 'PUBLISHED' : live.length ? 'WORK_PUBLISHED' : 'UNKNOWN',
              status: exact || (legacy && d.revisionNo === 1) ? 'PUBLISHED' : 'DRAFT',
            },
          });
        }
        for (const plan of s.planEntries.filter(
          (x) => x.workId === work.workId || x.draftAssetId === work.id,
        ))
          changes.push({
            table: 'planEntries',
            row: { ...plan, status: live.length ? 'PUBLISHED' : 'DRAFTED', updatedAt: now },
          });
        return commit(work.id, changes);
      }
      if (action === 'remove' && work) {
        ensure(
          !work.imported && work.editorialState !== 'FINAL' && work.workingState,
          '原件和定稿不可删除',
        );
        const changes: Mutation[] = [];
        const alternatives = s.draftAssets.filter(
          (x) => x.workId === work.workId && x.id !== work.id && !x.hidden,
        );
        const facts = s.publicationFacts.filter((x) => x.workId === work.workId);
        const preserve =
          facts.some((f) => f.draftId === work.id) ||
          (work.revisionNo === 1 &&
            (alternatives.length ||
              facts.length ||
              s.workTopics.some((x) => x.workId === work.workId)));
        changes.push({
          table: 'draftAssets',
          row: {
            ...work,
            hidden: true,
            title: '已移除草稿',
            content: '',
            workingState: undefined,
            evidence: undefined,
            attachments: undefined,
          },
          remove: !preserve,
        });
        for (const plan of s.planEntries.filter((x) => x.draftAssetId === work.id)) {
          const next = alternatives.find((x) => x.originPlanEntryId === plan.id);
          const published = plan.status === 'PUBLISHED' || effective(facts).length;
          changes.push({
            table: 'planEntries',
            row: {
              ...plan,
              draftAssetId: next?.id,
              workId: next || published ? work.workId : undefined,
              status: published ? 'PUBLISHED' : next ? 'DRAFTED' : 'TODO',
              updatedAt: now,
            },
          });
        }
        return commit(work.id, changes);
      }
      if (action === 'model' || action === 'extract') {
        ensure(!modelRequests.has(opId), '已使用的请求，请重新确认');
        modelRequests.add(opId);
        const task: Task = action === 'extract' ? 'profileExtract' : q.task;
        ensure(Object.hasOwn(tasks, task));
        let input: Record<string, unknown>,
          parents: ReturnType<typeof projectInput>['parents'] = [],
          allowed: string[] = [];
        if (action === 'extract') {
          const m = find(s.projectMaterials, q.id);
          usable(m);
          ensure(m.revision === q.revision, changed);
          string(q.excerpt, 8000);
          ensure(
            m.text.includes(q.excerpt) && ['PROFILE', 'RULE', 'METHOD', 'REFERENCE'].includes(m.kind),
            '只允许提炼选定原文',
          );
          input = { sources: [{ id: m.id, text: q.excerpt }] };
          allowed = [m.id];
        } else {
          ensure(work?.workingState && task !== 'profileExtract' && work.editorialState !== 'FINAL');
          const result = projectInput(s, p, work, task, q.range, q.hint);
          input = result.input;
          parents = result.parents;
          allowed = [...parents.map((x) => x.id), work.id, work.workingState.planId].filter(Boolean);
          for (const rule of s.activeRules)
            if (allowed.includes(rule.id) && rule.sourceId) allowed.push(rule.sourceId);
        }
        const messages = [
          { role: 'system' as const, content: instruction(task) },
          { role: 'user' as const, content: JSON.stringify(input) },
        ];
        const validateContent = async () => {
          host.guard(JSON.stringify(messages), ws);
          const excerpts: Record<string, string> = {};
          for (const id of allowed) {
            const material = s.projectMaterials.find((m) => m.id === id);
            if (!material) continue;
            const rule = s.activeRules.find((r) => r.sourceId === id && allowed.includes(r.id));
            const excerpt =
              action === 'extract'
                ? q.excerpt
                : parents.some((p) => p.id === id)
                  ? s.grants[id]?.excerpt
                  : rule?.excerpt;
            if (excerpt) excerpts[id] = excerpt;
          }
          await publicGuard(reader(web), host.knowledge(), JSON.stringify(messages), allowed, excerpts);
        };
        await validateContent();
        const settings = await host.settings();
        const settingsHash = writingDigest(settings);
        const stable = async () => {
          await recheck();
          await validateContent();
          ensure(settingsHash === writingDigest(await host.settings()), changed);
          scopeCheck();
        };
        await review(
          host.window(),
          '项目创作 · ' + task,
          settings.apiBaseUrl + '/chat/completions · ' + settings.modelName,
          messages,
          ctrl.signal,
        );
        await stable();
        let output = '';
        const signal = AbortSignal.any([ctrl.signal, AbortSignal.timeout(120000)]);
        await streamChatCompletion(
          settings,
          messages,
          {
            onChunk() {},
            onDone(v) {
              output = v;
            },
            onError(msg) {
              throw Error(msg);
            },
          },
          signal,
        );
        ensure(!signal.aborted, '已取消或超时');
        await stable();
        const result = parseResult(task, output, input, work?.format);
        if (work) {
          if (task === 'projectReview') {
            p.reviews[work.id] = {
              digest: fingerprint(s, work),
              issues: [
                ...result.issues,
                ...result.unverified.map((x: string) => ({
                  checkId: '事实',
                  quote: '',
                  reason: x,
                  suggestion: '请人工核实',
                  severity: 'ADVICE',
                })),
              ],
            };
            delete p.checks[work.id];
          } else {
            const all = [...(p.lineage[work.id] ?? []), ...parents];
            p.lineage[work.id] = Array.from(new Map(all.map((r) => [r.id, r])).values());
          }
          await grant();
        }
        return result;
      }
      ensure(work?.workingState && !work.imported && work.editorialState !== 'FINAL');
      const w = work.workingState,
        t = selectedTemplate(s, w);
      validateWriting(w, t);
      const inputDigest = fingerprint(s, work);
      const ids = p.checks[work.id] ?? {};
      const verified = w.claims.map((_, i) => ids['证据' + i] === claimDigest(s, work, i));
      const { rules, topics, plan, materials } = dependencies(s, w);
      const local = localChecks(w, t, rules, verified);
      const independent = p.reviews[work.id];
      const issues = independent?.digest === inputDigest ? independent.issues : [];
      if (t.checks.includes('independentReview') && independent?.digest !== inputDigest)
        local.errors.push('请对当前版本发起独立审稿');
      for (const [i, item] of issues.entries()) {
        if (item.severity === 'BLOCK') local.errors.push('审稿阻断项需修改后重审 · ' + item.reason);
        else local.checks.push('处理建议 ' + (i + 1));
      }
      if (materials.some((m) => m.sourceState !== 'CURRENT'))
        local.errors.push('材料来源已变化，请重新核实');
      const done = [
        ...local.checks.filter((k) => ids[k] === inputDigest),
        ...verified.flatMap((v, i) => (v ? ['证据' + i] : [])),
      ];
      const report: Report = {
        ...local,
        issues,
        inputDigest,
        done,
        duplicates: duplicates(w, s.draftAssets, work.workId),
      };
      if (action === 'check') return report;
      if (action === 'attest') {
        string(q.checkId, 180);
        const match = q.checkId.match(/^证据(\d+)$/),
          index = match ? Number(match[1]) : -1;
        if (match) assertEvidence(s, w, index);
        else ensure(report.checks.includes(q.checkId), '无效的核验项');
        const claim = w.claims[index];
        const refs = claim?.refIds.map((id) => find([...materials, ...s.sourceItems], id));
        await confirm(
          '人工核验 · ' + q.checkId,
          match
            ? { 论断: claim, 依据: refs }
            : { 正文: w.body, 附件: w.attachments, 规则: rules, 问题: issues, 核验: report.warnings },
        );
        if (!match && work.editorialState !== 'REVIEW') {
          await commit(work.id, [{ table: 'draftAssets', row: { ...work, editorialState: 'REVIEW' } }]);
        }
        p.checks[work.id] = { ...ids, [q.checkId]: match ? claimDigest(s, work, index) : inputDigest };
        await grant();
        return;
      }
      ensure(
        action === 'finalize' &&
          report.errors.length === 0 &&
          report.checks.every((c) => done.includes(c)),
        '存在阻断项或未完成的人工核验',
      );
      await confirm('确认定稿', {
        作品号: w.workNo,
        标题: w.title,
        正文: w.body,
        附件: w.attachments,
        论断: w.claims,
        提示: report.warnings,
        选题: topics.map((t) => t.title),
      });
      const final = {
        ...work,
        revision: work.revision + 1,
        updatedAt: now,
        workingState: undefined,
        inputDigest,
        ruleSnapshot: rules,
        editorialState: 'FINAL',
      };
      const changes: Mutation[] = [{ table: 'draftAssets', row: final }];
      const relations = s.workTopics.filter((r) => r.workId === work.workId);
      for (const id of new Set([...relations.map((r) => r.topicId), ...w.topicIds])) {
        const old = relations.find((r) => r.topicId === id);
        const relation =
          w.topicIds[0] === id ? 'PRIMARY' : w.topicIds.includes(id) ? 'RELATED' : 'UNLINKED';
        if (old?.relation === relation) continue;
        const row: Relation = {
          ...base(),
          ...old,
          updatedAt: now,
          revision: (old?.revision ?? 0) + 1,
          relation,
          topicId: id,
          workId: work.workId,
          confirmedAt: now,
          changes: [...(old?.changes ?? []), { at: now, relation }],
        };
        changes.push({ table: 'workTopics', row });
      }
      for (const topic of topics)
        changes.push({ table: 'topicItems', row: { ...topic, draftAssetId: work.id, updatedAt: now } });
      if (plan)
        changes.push({
          table: 'planEntries',
          row: {
            ...plan,
            draftAssetId: work.id,
            workId: work.workId,
            status: plan.status === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFTED',
            updatedAt: now,
          },
        });
      return commit(work.id, changes);
    } finally {
      if (signalled) {
        busy = false;
        host.active.delete(q.requestId);
      }
    }
  });
}

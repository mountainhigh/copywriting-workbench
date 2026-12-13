import type { WebContents } from 'electron';
import type { EntityMode, KnowledgeBaseRecord } from '../src/types/workbench';
import type { TaskRequest, CreativeRows } from '../src/types/creative';
import { assertCurrent, currentScope } from '../src/core/project';
import type { DirectoryMaterial } from '../src/types/directory';
import type { Grant, Rule } from '../src/types/writing';
import { writingDigest } from './writingPolicy';
import { belongs, workspace, canSchedule } from '../src/core/creative';
import { approvedAnswers } from '../src/core/interview';
import { safeUrl } from '../src/core/sources';
import { weekDates, checkArticle } from '../src/core/plans';
import { buildSafeContextForLLM, parseKnowledgeBase } from '../src/core/kbParser';
import { tasks } from './contract';

type Knowledge = Record<string, KnowledgeBaseRecord>;
type ResourceRows = CreativeRows & { projectMaterials: DirectoryMaterial[]; projectRules: Rule[] };
type Resource = keyof ResourceRows;
export type ProjectGrants = Record<string, Grant>;
const stale = () => Error('资料已修改、未审核或不属于当前工作区，请重新选择');
// Read IndexedDB from an isolated world. No page functions, renderer-provided rows or raw SQL.
async function read(idb: string, table: string, ids: string[] | null) {
  return new Promise<any[]>((resolve, reject) => {
    const open = indexedDB.open(idb);
    open.onupgradeneeded = () => open.transaction?.abort();
    open.onerror = () => reject(Error('无法读取本地资料'));
    open.onsuccess = () => {
      const database = open.result;
      try {
        const tx = database.transaction(table);
        const store = tx.objectStore(table);
        const requests = ids ? ids.map((id) => store.get(id)) : [store.getAll()];
        tx.oncomplete = () => resolve(ids ? requests.map((r) => r.result) : requests[0].result);
        tx.onabort = () => reject(Error('读取资料失败'));
      } catch {
        reject(Error('请等待本地资料升级完成'));
      } finally {
        database.close();
      }
    };
  });
}
export function reader(sender: WebContents) {
  const select = async <K extends Resource>(table: K, ids: string[] | null): Promise<ResourceRows[K]> =>
    sender.executeJavaScriptInIsolatedWorld(177, [
      {
        code:
          '(' +
          read.toString() +
          ")('copywriting-workbench-v1'," +
          JSON.stringify(table) +
          ',' +
          JSON.stringify(ids) +
          ')',
      },
    ]);
  return Object.assign(select, { hasProjects: true });
}
type Reader = ReturnType<typeof reader>;
export function checkedIds(value: unknown, max: number): string[] {
  if (
    !Array.isArray(value) ||
    value.length > max ||
    new Set(value).size !== value.length ||
    value.some((id) => typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id))
  )
    throw stale();
  return value;
}
export async function strategies(
  get: Reader,
  mode: EntityMode,
  ids: unknown,
  kb?: KnowledgeBaseRecord,
) {
  const rows = await get('writingStrategies', checkedIds(ids ?? [], 2));
  return rows.map((s) => {
    if (
      !belongs(s, mode) ||
      !s.isEnabled ||
      (s.kind === 'PERSONAL_STYLE' && mode !== 'PERSONAL') ||
      (s.kbId && (kb?.id !== s.kbId || s.kbRevision !== kb?.updatedAt))
    )
      throw stale();
    return {
      id: s.id,
      revision: s.revision,
      rules: s.rules.map((x) => text(x)),
      avoid: s.avoid.map((x) => text(x)),
    };
  });
}
function text(s: unknown, max = 50000) {
  if (s === undefined) return '';
  if (typeof s !== 'string' || s.length > max) throw Error('输入格式无效或过长');
  return s.trim();
}

export function checkedKb(knowledge: Knowledge, mode: EntityMode, id?: string, revision?: number) {
  if (!id) return;
  if (typeof id !== 'string') throw stale();
  const kb = knowledge[id];
  if (
    !kb?.reviewed ||
    kb.workspaceId !== workspace(mode) ||
    kb.entityType !== mode ||
    kb.updatedAt !== revision ||
    !kb.l1PublicContent.trim()
  )
    throw stale();
  const parsed = parseKnowledgeBase(kb.fileName, kb.rawContent, mode);
  if (parsed.entityType !== mode || parsed.l1PublicContent !== kb.l1PublicContent) throw stale();
  return kb;
}

export async function publicGuard(
  get: Reader,
  knowledge: Knowledge,
  content: string,
  allowedIds: string[] = [],
  excerpts?: Record<string, string>,
) {
  const normalized = content.normalize('NFKC').replace(/\\n/g, '\n');
  const unsafe = () => {
    throw Error('内容可能含未公开资料、内部标记或密钥，请删去后重试');
  };
  if (
    /(?:^|[^A-Za-z0-9])L\s*[23](?:\b|_|区)|私有管理库|sk-[\w-]{12,}|BEGIN [\w ]*PRIVATE KEY|Bearer\s+\S{8,}/i.test(
      normalized,
    )
  )
    unsafe();
  // Only local paths, never URLs. The guard gives one uniform rejection so a
  // request cannot inspect another project's material or the reason it matched.
  if (
    /(?:^|[\s"'(])(?:[a-z]:[\\/]|\\\\[^\\\s]+\\|\/(?:Users|home|private|Volumes|var|etc)\/)/i.test(
      normalized,
    )
  )
    unsafe();
  const scope = currentScope();
  const sharedPublic = new Set<string>();
  const normalizeLine = (s: string) => s.replace(/^[-*>#\s]+/, '').trim();
  for (const kb of Object.values(knowledge)) {
    if (kb.workspaceId === scope.workspaceId && kb.reviewed)
      for (const line of kb.l1PublicContent.normalize('NFKC').split(/[\r\n，。；,;]+/))
        sharedPublic.add(normalizeLine(line));
  }
  const check = (value: string, otherProject = false) => {
    if (typeof value !== 'string' || !value) return;
    for (const line of value.normalize('NFKC').split(/[\r\n，。；,;]+/)) {
      const item = normalizeLine(line);
      if (otherProject && sharedPublic.has(item)) continue;
      if (item.length >= 4 && normalized.includes(item)) unsafe();
      for (const token of item.match(/[\w-]{10,}/g) ?? []) if (normalized.includes(token)) unsafe();
    }
  };
  for (const kb of Object.values(knowledge)) {
    if (!kb.reviewed || kb.workspaceId !== scope.workspaceId) {
      check(kb.rawContent, kb.workspaceId !== scope.workspaceId);
      continue;
    }
    const p = kb.rawContent.indexOf(kb.l1PublicContent);
    if (p > 0) check(kb.rawContent.slice(0, p));
    if (p >= 0) check(kb.rawContent.slice(p + kb.l1PublicContent.length));
  }
  const records = await get('kbInterviews', null);
  for (const row of records)
    for (const a of row.answers) {
      if (
        row.workspaceId !== scope.workspaceId ||
        a.questionId === 'private' ||
        !approvedAnswers([a]).length
      )
        check(a.text, row.workspaceId !== scope.workspaceId);
      if (a.recorded && a.recorded !== a.text) check(a.recorded);
    }
  if (get.hasProjects) {
    const allowed = new Set(allowedIds);
    const denied = (item: { id: string; workspaceId: string }) =>
      item.workspaceId !== scope.workspaceId || !allowed.has(item.id);
    const [materials, rules, plans] = await Promise.all([
      get('projectMaterials', null),
      get('projectRules', null),
      get('planEntries', null),
    ]);
    const approved = new Map<string, string>();
    for (const m of materials) {
      if (m.kind === 'DOCUMENT') continue;
      if (!denied(m) && !excerpts) continue;
      const excerpt = !denied(m) && excerpts?.[m.id];
      if (excerpt && m.text.includes(excerpt)) approved.set(m.id, excerpt);
      const guardField = (value: string) => {
        const accepted = approved.get(m.id);
        if (!accepted || !value) return check(value);
        if (!accepted.includes(value)) for (const part of value.split(accepted)) check(part);
      };
      guardField(m.text);
      for (const fields of [m.baseFields, m.localFields]) {
        if (!fields) continue;
        for (const field of [
          'title',
          'angle',
          'text',
          'body',
          'message',
          'content',
          'question',
          'audience',
        ])
          guardField(fields[field]);
      }
    }
    for (const r of rules)
      if (denied(r) && r.kind !== 'TEMPLATE') {
        check(r.message);
        check(r.avoid);
      }
    for (const p of plans) {
      if (!denied(p)) continue;
      if (p.workspaceId !== scope.workspaceId) check(p.title);
      else if (
        p.parentMaterialIds?.length &&
        !p.parentMaterialIds.some((id) => approved.get(id)?.includes(p.title))
      )
        check(p.title);
    }
  }
  assertCurrent(scope);
}

export async function assemble(
  req: TaskRequest,
  get: Reader,
  knowledge: Knowledge,
  grants: ProjectGrants = {},
) {
  const { mode, task, input: i } = req;
  if (req.scope) {
    assertCurrent(req.scope);
    if (req.scope.entityMode !== mode) throw stale();
  }
  if (!Object.hasOwn(tasks, task)) throw Error('任务无效');
  const scope = { entityMode: mode, workspaceId: workspace(mode) };
  if (['interviewFollowup', 'interviewOrganize', 'styleBuild'].includes(task)) {
    if (mode !== 'PERSONAL') throw stale();
    const [r] = await get('kbInterviews', checkedIds([i.interviewId], 1));
    if (!belongs(r, mode) || i.revision !== r.reviewRevision) throw stale();
    const answers = approvedAnswers(r.answers);
    if (!answers.length) throw Error('请先审核允许外发的回答');
    if (task === 'interviewFollowup' && r.followupCount >= 3) throw Error('最多追问三次');
    return {
      ...scope,
      revision: r.reviewRevision,
      approvedAnswers: answers,
      remaining: 3 - r.followupCount,
    };
  }
  if (task === 'contentAnalyze') {
    const inputText = checkArticle(text(i.inputText, 100000));
    if (!inputText || /^https?:\/\/\S+$/i.test(inputText)) throw Error('请补充作品正文');
    const inputUrl = text(i.inputUrl);
    if (inputUrl && !safeUrl(inputUrl)) throw Error('请检查来源链接');
    return {
      ...scope,
      inputTitle: text(i.inputTitle),
      inputText,
      inputUrl,
      userMetrics: text(i.userMetrics),
    };
  }
  const kb = checkedKb(knowledge, mode, req.kbId, req.kbRevision);
  const platformMode = text(i.platformMode);
  if (!['MOMENTS', 'ARTICLE', 'VIDEO', 'ALL_IN_ONE'].includes(platformMode)) throw stale();
  const common = {
    ...scope,
    platformMode,
    goal: text(i.goal),
    kbRevision: kb?.updatedAt,
    context: kb ? buildSafeContextForLLM(kb, false) : '',
    strategies: await strategies(get, mode, i.strategyIds, kb),
  };
  if (task === 'topicGenerate') {
    const sources = await get('sourceItems', checkedIds(i.sourceIds, 5));
    const sourceItems = sources.map((s) => {
      if (!belongs(s, mode) || (s.url && !safeUrl(s.url))) throw stale();
      return {
        id: s.id,
        revision: s.revision ?? s.updatedAt,
        title: text(s.title),
        snippet: text(s.snippet),
        url: s.url,
        publishedAt: s.publishedAt,
        verification: s.verification,
      };
    });
    const userBrief = text(i.userBrief);
    if (!kb && !sourceItems.length && !userBrief) throw Error('请填写创作需求或选择素材');
    return { ...common, sourceItems, userBrief };
  }
  const dates = weekDates(text(i.startDate));
  const { frequency, availableSlots } = i;
  if (
    typeof frequency !== 'number' ||
    !Number.isInteger(frequency) ||
    frequency < 1 ||
    frequency > 7 ||
    !Array.isArray(availableSlots) ||
    availableSlots.length < frequency ||
    new Set(availableSlots).size !== availableSlots.length ||
    availableSlots.some((n) => !Number.isInteger(n) || n < 0 || n > 6)
  )
    throw Error('可用日期不足或频率有误');
  const rows = await get('topicItems', checkedIds(i.topicIds ?? [], 30));
  const topics = await Promise.all(
    rows.map(async (t) => {
      if (!belongs(t, mode) || !canSchedule(t)) throw stale();
      if (t.kind === 'IMPORTED' || t.materialId) {
        if (!t.materialId || mode !== 'PERSONAL') throw stale();
        const [m] = await get('projectMaterials', checkedIds([t.materialId], 1));
        const grant = grants[t.materialId];
        if (
          !m ||
          m.id !== t.materialId ||
          m.workspaceId !== t.workspaceId ||
          m.targetId !== t.id ||
          m.kind !== 'TOPIC' ||
          m.entityMode !== 'PERSONAL' ||
          m.sourceState !== 'CURRENT' ||
          m.restricted ||
          !grant?.uses.includes('PLAN') ||
          grant.digest !== writingDigest(m) ||
          !grant.excerpt?.trim() ||
          !m.text.includes(grant.excerpt)
        )
          throw Error('导入选题尚未获准用于策划或来源发生变化，请在项目资料中重新审核');
        // Never substitute the local title or angle for the approved excerpt.
        return {
          id: t.id,
          title: grant.excerpt,
          angle: '',
          sourceIds: [],
          approval: {
            id: m.id,
            digest: writingDigest(grant),
            revision: m.revision,
          },
        };
      }
      const sources = await get('sourceItems', checkedIds(t.sourceIds, 5));
      if (sources.some((s) => !belongs(s, mode))) throw stale();
      return {
        id: t.id,
        revision: t.revision ?? t.updatedAt,
        title: text(t.title),
        angle: text(t.angle),
        sourceIds: checkedIds(t.sourceIds, 5),
      };
    }),
  );
  if (req.scope) assertCurrent(req.scope);
  return { ...common, frequency, availableSlots, dates, preference: text(i.preference), topics };
}

import type { WebContents } from 'electron';
import type { EntityMode, KnowledgeBaseRecord } from '../src/types/workbench';
import type { TaskRequest, CreativeRows } from '../src/types/creative';
import { belongs, workspace } from '../src/core/creative';
import { approvedAnswers } from '../src/core/interview';
import { safeUrl } from '../src/core/sources';
import { weekDates, checkArticle } from '../src/core/plans';
import { buildSafeContextForLLM, parseKnowledgeBase } from '../src/core/kbParser';
import { tasks } from './contract';

type Knowledge = Record<string, KnowledgeBaseRecord>;
type Resource = keyof CreativeRows;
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
  return async <K extends Resource>(table: K, ids: string[] | null): Promise<CreativeRows[K]> =>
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
export async function strategies(get: Reader, mode: EntityMode, ids: unknown) {
  const rows = await get('writingStrategies', checkedIds(ids ?? [], 2));
  return rows.map((s) => {
    if (!belongs(s, mode) || !s.isEnabled || (s.kind === 'PERSONAL_STYLE' && mode !== 'PERSONAL'))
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
    kb.entityType !== mode ||
    kb.updatedAt !== revision ||
    !kb.l1PublicContent.trim()
  )
    throw stale();
  const parsed = parseKnowledgeBase(kb.fileName, kb.rawContent, mode);
  if (parsed.entityType !== mode || parsed.l1PublicContent !== kb.l1PublicContent) throw stale();
  return kb;
}

export async function publicGuard(get: Reader, knowledge: Knowledge, content: string) {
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
  const check = (value: string) => {
    for (const line of value.normalize('NFKC').split(/[\r\n，。；,;]+/)) {
      const item = line.replace(/^[-*>#\s]+/, '').trim();
      if (item.length >= 4 && normalized.includes(item)) unsafe();
      for (const token of item.match(/[\w-]{10,}/g) ?? []) if (normalized.includes(token)) unsafe();
    }
  };
  for (const kb of Object.values(knowledge)) {
    if (!kb.reviewed) {
      check(kb.rawContent);
      continue;
    }
    const p = kb.rawContent.indexOf(kb.l1PublicContent);
    if (p > 0) check(kb.rawContent.slice(0, p));
    if (p >= 0) check(kb.rawContent.slice(p + kb.l1PublicContent.length));
  }
  const records = await get('kbInterviews', null);
  for (const row of records)
    for (const a of row.answers) {
      if (a.questionId === 'private' || !approvedAnswers([a]).length) check(a.text);
      if (a.recorded && a.recorded !== a.text) check(a.recorded);
    }
}
export async function assemble(req: TaskRequest, get: Reader, knowledge: Knowledge) {
  const { mode, task, input: i } = req;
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
    strategies: await strategies(get, mode, i.strategyIds),
  };
  if (task === 'topicGenerate') {
    const sources = await get('sourceItems', checkedIds(i.sourceIds, 5));
    const sourceItems = sources.map((s) => {
      if (!belongs(s, mode) || (s.url && !safeUrl(s.url))) throw stale();
      return {
        id: s.id,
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
  const topics = rows.map((t) => {
    if (!belongs(t, mode) || t.status === 'ARCHIVED') throw stale();
    return {
      id: t.id,
      title: text(t.title),
      angle: text(t.angle),
      sourceIds: checkedIds(t.sourceIds, 5),
    };
  });
  return { ...common, frequency, availableSlots, dates, preference: text(i.preference), topics };
}

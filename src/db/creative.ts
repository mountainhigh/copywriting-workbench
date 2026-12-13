import type { Table } from 'dexie';
import { db } from './database';
import { belongsTo, emptyRows, replaceableTopics } from '../core/creative';
import { currentScope, assertCurrent, type Scope } from '../core/project';
import type { ChatSession, DraftAsset, EntityMode } from '../types/workbench';
import type { CreativeRows, Topic, PlanEntry } from '../types/creative';
import type { Work } from '../types/writing';

const pending = new Set<Promise<unknown>>();
export async function waitCreativeWrites() {
  while (pending.size) await Promise.all([...pending]);
}

// Queued interview edits are already pending even before Dexie starts the write.
export function trackCreativeWrite<T>(job: Promise<T>) {
  pending.add(job);
  return job.finally(() => pending.delete(job));
}

// The captured epoch identifies the page that started the work. Throwing inside
// the Dexie transaction also rolls back any earlier writes in that transaction.
export async function commit<T>(scope: Scope, tables: Table[], write: () => Promise<T>): Promise<T> {
  assertCurrent(scope);
  const job = db.transaction('rw', tables, async () => {
    assertCurrent(scope);
    const result = await write();
    assertCurrent(scope);
    return result;
  });
  const result = await trackCreativeWrite(job);
  assertCurrent(scope);
  return result;
}

export async function readRows(mode: EntityMode) {
  const scope = currentScope();
  if (mode !== scope.entityMode) return emptyRows;
  const tables = Object.keys(emptyRows) as (keyof CreativeRows)[];
  const entries = await Promise.all(
    tables.map(async (name) => [
      name,
      await db
        .table(name)
        .where('workspaceId')
        .equals(scope.workspaceId)
        .filter((row) => belongsTo(row, scope))
        .reverse()
        .sortBy('updatedAt'),
    ]),
  );
  assertCurrent(scope);
  return Object.fromEntries(entries) as CreativeRows;
}

export async function updateTopic(scope: Scope, t: Topic, patch: Partial<Topic>) {
  await commit(scope, [db.topicItems], async () => {
    const fresh = await db.topicItems.get(t.id);
    if (
      !fresh ||
      !belongsTo(fresh, scope) ||
      fresh.updatedAt !== t.updatedAt ||
      fresh.revision !== t.revision
    )
      throw Error('选题已变更，请重新选择');
    await db.topicItems.update(t.id, {
      ...patch,
      revision: (fresh.revision ?? 0) + 1,
      updatedAt: Date.now(),
    });
  });
}

// Must run in the same transaction as the insert. Backlinks can outlive the
// old single-pointer fields, in particular after a second work uses a topic.
export async function archiveUnreferenced(scope: Scope) {
  const ids = new Set<string>();
  const mark = (id?: string) => {
    if (id) ids.add(id);
  };
  const local = (table: Table) => table.where('workspaceId').equals(scope.workspaceId);
  await local(db.planEntries).each((p) => mark(p.topicId));
  await local(db.sessions).each((s) => mark(s.originTopicId));
  await local(db.draftAssets).each((d) => {
    mark(d.originTopicId);
    if (Array.isArray(d.workingState?.topicIds)) d.workingState.topicIds.forEach(mark);
  });
  await local(db.workTopics).each((link) => mark(link.topicId));
  const rows = await local(db.topicItems).toArray();
  const old = replaceableTopics(rows, ids, scope);
  if (old.length)
    await db.topicItems.bulkPut(
      old.map((t) => ({
        ...t,
        status: 'ARCHIVED' as const,
        updatedAt: Date.now(),
        revision: (t.revision ?? 0) + 1,
      })),
    );
}

export async function archive(rows: DraftAsset[], session: ChatSession | null) {
  const scope = currentScope();
  if (
    !rows.length ||
    rows.some((row) => row.workspaceId !== scope.workspaceId || row.entityType !== scope.entityMode)
  )
    throw Error('文稿不属于当前项目');
  await commit(scope, [db.draftAssets, db.sessions, db.planEntries, db.topicItems], async () => {
    const first = rows[0];
    for (const row of rows) {
      row.workId = row.id;
      row.revisionNo = 1;
      row.publicationState = 'UNKNOWN';
      Object.assign(row, { revision: 1, createdAt: Date.now() });
    }
    if (session) {
      const found = await db.sessions.get(session.id);
      if (
        !found ||
        found.workspaceId !== scope.workspaceId ||
        found.entityMode !== scope.entityMode ||
        session.workspaceId !== scope.workspaceId ||
        session.entityMode !== scope.entityMode
      )
        throw Error('会话已变化，请重新选择');
      const plan = found.originPlanEntryId && (await db.planEntries.get(found.originPlanEntryId));
      const topic = found.originTopicId && (await db.topicItems.get(found.originTopicId));
      if ((plan && !belongsTo(plan, scope)) || (topic && !belongsTo(topic, scope)))
        throw Error('关联已失效');
      for (const row of rows) {
        row.originSessionId = found.id;
        if (plan) row.originPlanEntryId = plan.id;
        if (topic) row.originTopicId = topic.id;
      }
      const changes = { draftAssetId: first.id, sessionId: found.id, updatedAt: Date.now() };
      if (plan && plan.status !== 'PUBLISHED')
        await db.planEntries.update(plan.id, {
          ...changes,
          workId: first.workId,
          status: 'DRAFTED',
          revision: (plan.revision ?? 0) + 1,
        });
      if (topic)
        await db.topicItems.update(topic.id, { ...changes, revision: (topic.revision ?? 0) + 1 });
    }
    await db.draftAssets.bulkAdd(rows);
  });
}

export async function markPlanPublished(scope: Scope, plan: PlanEntry) {
  const draft = plan.draftAssetId && (await db.draftAssets.get(plan.draftAssetId));
  if (
    !draft ||
    draft.workspaceId !== scope.workspaceId ||
    draft.entityType !== scope.entityMode ||
    !draft.workId ||
    draft.hidden ||
    (plan.workId && draft.workId !== plan.workId)
  )
    throw Error('请先关联文稿，再记录实际发布');
  if (draft.imported || draft.editorialState) throw Error('请在项目作品中核对实际发布版本');
  const now = Date.now();
  if (draft.publicationState !== 'PUBLISHED') {
    await db.table('publicationFacts').add({
      id: crypto.randomUUID(),
      workspaceId: scope.workspaceId,
      workId: draft.workId,
      draftId: draft.id,
      origin: 'MANUAL',
      platform: draft.platform,
      recordedAt: now,
      createdAt: now,
      updatedAt: now,
      revision: 1,
    });
    await db.draftAssets.update(draft.id, {
      status: 'PUBLISHED',
      publicationState: 'PUBLISHED',
      updatedAt: now,
    });
  }
}

export async function removeDraft(row: DraftAsset) {
  const scope = currentScope();
  await commit(
    scope,
    [db.draftAssets, db.planEntries, db.topicItems, db.workTopics, db.publicationFacts],
    async () => {
      const target = (await db.draftAssets.get(row.id)) as Work | undefined;
      if (
        !target ||
        target.workspaceId !== scope.workspaceId ||
        target.entityType !== scope.entityMode ||
        target.updatedAt !== row.updatedAt ||
        target.imported ||
        target.editorialState === 'FINAL'
      )
        throw Error('该文稿不允许删除或已发生变化');
      const { workspaceId, workId } = target;
      const others = await db.draftAssets
        .where('workspaceId')
        .equals(workspaceId)
        .filter(
          (d) =>
            d.entityType === target.entityType &&
            d.workId === workId &&
            d.id !== row.id &&
            !(d as Work).hidden,
        )
        .toArray();
      const linked = await db.workTopics
        .where('[workspaceId+workId+topicId]')
        .between([workspaceId, workId, ''], [workspaceId, workId, '\uffff'])
        .count();
      const facts = await db.publicationFacts
        .where('[workspaceId+workId]')
        .equals([workspaceId, workId])
        .toArray();
      const corrected = new Set(facts.map((f) => f.supersedesId).filter(Boolean));
      const published =
        target.status === 'PUBLISHED' ||
        target.publicationState === 'PUBLISHED' ||
        facts.some((f) => f.origin !== 'CORRECTION' && !corrected.has(f.id));
      if (
        facts.some((f) => f.draftId === target.id) ||
        (target.revisionNo === 1 && (published || facts.length || linked || others.length))
      ) {
        const minimal = {
          id: target.id,
          workId,
          workspaceId,
          entityType: target.entityType,
          revisionNo: target.revisionNo,
          workNo: target.workNo,
          seriesKey: target.seriesKey,
          series: target.series,
          updatedAt: Date.now(),
          createdAt: target.createdAt,
          revision: (target.revision ?? 0) + 1,
          platform: target.platform,
          status: target.status,
          publicationState: target.publicationState,
          hidden: true,
          title: '',
          content: '',
          charCount: 0,
          isStarred: false,
        };
        await db.draftAssets.put(minimal);
      } else await db.draftAssets.delete(row.id);
      await db.planEntries
        .where('draftAssetId')
        .equals(row.id)
        .filter((p) => belongsTo(p, scope))
        .modify((p) => {
          const other = others.find((d) => d.originPlanEntryId === p.id);
          p.draftAssetId = other?.id;
          p.updatedAt = Date.now();
          p.revision = (p.revision ?? 0) + 1;
          if (published) p.status = 'PUBLISHED';
          if (!other && !published && p.status !== 'PUBLISHED') {
            p.status = 'TODO';
            p.sessionId = undefined;
            p.workId = undefined;
          }
        });
      await db.topicItems
        .filter((t) => t.draftAssetId === row.id && belongsTo(t, scope))
        .modify((t) => {
          t.draftAssetId = others.find((d) => d.originTopicId === t.id)?.id;
          t.revision = (t.revision ?? 0) + 1;
          t.updatedAt = Date.now();
        });
    },
  );
}

import { db } from './database';
import { belongs, emptyRows, workspace } from '../core/creative';
import type { ChatSession, DraftAsset, EntityMode } from '../types/workbench';
import type { CreativeRows } from '../types/creative';

export async function readRows(mode: EntityMode) {
  const tables = Object.keys(emptyRows) as (keyof CreativeRows)[];
  const entries = await Promise.all(
    tables.map(async (name) => [
      name,
      await db
        .table(name)
        .where('workspaceId')
        .equals(workspace(mode))
        .filter((row) => belongs(row, mode))
        .reverse()
        .sortBy('updatedAt'),
    ]),
  );
  return Object.fromEntries(entries) as CreativeRows;
}
export async function archive(rows: DraftAsset[], session: ChatSession | null) {
  await db.transaction('rw', [db.draftAssets, db.planEntries, db.topicItems], async () => {
    const first = rows[0];
    if (session && session.entityMode === first.entityType) {
      const plan =
        session.originPlanEntryId && (await db.planEntries.get(session.originPlanEntryId));
      const topic = session.originTopicId && (await db.topicItems.get(session.originTopicId));
      for (const row of rows) {
        row.originSessionId = session.id;
        if (plan && belongs(plan, session.entityMode)) row.originPlanEntryId = plan.id;
        if (topic && belongs(topic, session.entityMode)) row.originTopicId = topic.id;
      }
      const changes = { draftAssetId: first.id, sessionId: session.id, updatedAt: Date.now() };
      if (plan && first.originPlanEntryId)
        await db.planEntries.update(plan.id, {
          ...changes,
          status: plan.status === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFTED',
        });
      if (first.originTopicId) await db.topicItems.update(first.originTopicId, changes);
    }
    await db.draftAssets.bulkAdd(rows);
  });
}
export async function removeDraft(row: DraftAsset) {
  await db.transaction('rw', [db.draftAssets, db.planEntries, db.topicItems], async () => {
    await db.draftAssets.delete(row.id);
    const other = await db.draftAssets
      .filter(
        (d) =>
          d.entityType === row.entityType &&
          !!row.originPlanEntryId &&
          d.originPlanEntryId === row.originPlanEntryId,
      )
      .first();
    await db.planEntries
      .where('draftAssetId')
      .equals(row.id)
      .filter((p) => belongs(p, row.entityType))
      .modify((p) => {
        p.draftAssetId = other?.id;
        p.updatedAt = Date.now();
        if (!other) {
          p.status = 'TODO';
          p.sessionId = undefined;
        }
      });
    await db.topicItems
      .filter((t) => t.draftAssetId === row.id && belongs(t, row.entityType))
      .modify({ draftAssetId: other?.originTopicId === row.originTopicId ? other?.id : undefined });
  });
}

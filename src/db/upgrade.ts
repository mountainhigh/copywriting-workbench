import type { Transaction } from 'dexie';
import { defaultId, defaults, originalStores } from '../core/project';

const legacyScope = (mode: unknown) =>
  mode === 'PERSONAL' || mode === 'ENTERPRISE' ? defaultId(mode) : 'quarantine';

export async function migrateV3(tx: Transaction) {
  await tx.table('workspaces').bulkAdd(defaults());
  const sessions = new Map<string, string>();
  for (const name of originalStores) {
    await tx
      .table(name)
      .toCollection()
      .modify((row) => {
        let id: string;
        switch (name) {
          case 'knowledgeBases':
          case 'draftAssets':
            id = legacyScope(row.entityType);
            break;
          case 'messages':
            id = sessions.get(row.sessionId) ?? 'quarantine';
            break;
          case 'inspirations':
            id = legacyScope(row.entityMode ?? 'PERSONAL');
            break;
          default:
            id = legacyScope(row.entityMode);
        }
        if (row.workspaceId !== undefined && row.workspaceId !== id) id = 'quarantine';
        row.workspaceId = id;
        if (name === 'sessions') sessions.set(row.id, id);
        if (name === 'topicItems') row.kind ??= 'LEGACY';
        if (name === 'draftAssets') {
          row.workId = row.id;
          row.revisionNo = 1;
          if (row.status === 'PUBLISHED') {
            // The old status contains no publication date or verified revision.
            row.publicationState = 'PUBLISHED';
          }
        }
      });
  }
  const published = await tx.table('draftAssets').where('status').equals('PUBLISHED').toArray();
  await tx.table('publicationFacts').bulkAdd(
    published.map((d) => ({
      id: 'legacy-' + d.id,
      workspaceId: d.workspaceId,
      workId: d.id,
      draftId: null,
      origin: 'LEGACY',
      platform: d.platform,
      occurredAt: null,
      recordedAt: Date.now(),
      revision: 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })),
  );
  const counts = Object.fromEntries(
    await Promise.all(originalStores.map(async (name) => [name, await tx.table(name).count()])),
  );
  await tx
    .table('operationReceipts')
    .add({
      id: 'upgrade-v3',
      workspaceId: 'system',
      kind: 'migration',
      counts,
      committedAt: Date.now(),
    });
}

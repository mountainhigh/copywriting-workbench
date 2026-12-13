import type { WebContents } from 'electron';
import type { Catalog } from '../src/types/writing';

export type Mutation = {
  table: keyof Catalog;
  row: { id: string; [key: string]: any };
  remove?: boolean;
};
export type Receipt = {
  id: string;
  workspaceId: string;
  requestDigest: string;
  kind: string;
  resultIds: string[];
  committedAt: number;
  revision?: number;
  inputDigest?: string;
};
type Commit = { changes: Mutation[]; receipt: Receipt; before: Catalog };
// Serialized into an isolated world. Issue all reads in one transaction and
// compare the initial project snapshot before any mutation or receipt.
function transaction(workspaceId: string, opId: string, batch?: Commit) {
  return new Promise<{ rows: Catalog; receipt?: Receipt }>((resolve, reject) => {
    const open = indexedDB.open('copywriting-workbench-v1');
    open.onupgradeneeded = () => open.transaction?.abort();
    open.onerror = () => reject(Error('无法打开工作区'));
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tables = [
          'projectMaterials',
          'projectRules',
          'draftAssets',
          'topicItems',
          'planEntries',
          'writingStrategies',
          'sourceItems',
          'workTopics',
          'publicationFacts',
        ] as const;
        const tx = db.transaction([...tables, 'operationReceipts'], batch ? 'readwrite' : 'readonly');
        const receipts = tx.objectStore('operationReceipts');
        const receipt = receipts.get(opId);
        const rows = {} as Catalog;
        let pending = tables.length;
        tx.onabort = () => reject(Error('资料已变化或编号冲突，请重新加载'));
        tx.oncomplete = () => resolve({ rows, receipt: receipt.result });
        for (const table of tables) {
          const req = tx.objectStore(table).index('workspaceId').getAll(workspaceId);
          req.onsuccess = () => {
            rows[table] = req.result;
            if (--pending || !batch || receipt.result) return;
            if (
              tables.some((name) => JSON.stringify(rows[name]) !== JSON.stringify(batch.before[name]))
            ) {
              tx.abort();
              return;
            }
            for (const change of batch.changes) {
              const { table, row, remove } = change;
              if (row.workspaceId !== workspaceId) {
                tx.abort();
                return;
              }
              const existing = rows[table].some((x) => x.id === row.id);
              const store = tx.objectStore(table);
              if (remove) {
                if (!existing) {
                  tx.abort();
                  return;
                }
                store.delete(row.id);
              } else if (existing) store.put(row);
              else store.add(row);
            }
            receipts.add(batch.receipt);
          };
        }
      } catch {
        reject(Error('提交失败，请检查版本和存储空间'));
      } finally {
        db.close();
      }
    };
  });
}
export async function store(web: WebContents, workspaceId: string, opId: string, batch?: Commit) {
  const args = JSON.stringify(JSON.stringify([workspaceId, opId, batch]));
  const result = await web.executeJavaScriptInIsolatedWorld(188, [
    { code: '(' + transaction.toString() + ')(...JSON.parse(' + args + '))' },
  ]);
  return result as Awaited<ReturnType<typeof transaction>>;
}

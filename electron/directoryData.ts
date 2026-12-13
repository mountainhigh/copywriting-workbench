import type { WebContents } from 'electron';
import type { DirectoryMaterial } from '../src/types/directory';

export type Row = { id: string; workspaceId: string; [key: string]: any };
export type Snapshot = {
  projectMaterials: DirectoryMaterial[];
  topicItems: Row[];
  draftAssets: Row[];
  importBatches: Row[];
};
export type Operation = { opId: string; requestDigest: string };
export type Change = { table: keyof Snapshot; row: Row };
export type Counts = Record<string, number>;
type Transaction = {
  workspaceId: string;
  operation?: Operation;
  changes?: Change[];
  expected?: Snapshot;
  counts?: Counts;
  probe?: boolean;
};

// Keep all IDB calls in the isolated world. Both the read set and generated writes
// come from the main process. No renderer-provided table names or mutation objects.
export function directoryTransaction(req: Transaction) {
  return new Promise<{ snapshot: Snapshot; result?: Counts }>((resolve, reject) => {
    const open = indexedDB.open('copywriting-workbench-v1');
    open.onupgradeneeded = () => open.transaction?.abort();
    open.onerror = () => reject(Error('资料库不可用'));
    open.onsuccess = () => {
      const db = open.result;
      try {
        if (db.version !== 30) throw Error();
        const { workspaceId, operation, changes, expected, counts } = req;
        const tables: (keyof Snapshot)[] = req.probe
          ? []
          : ['projectMaterials', 'topicItems', 'draftAssets', 'importBatches'];
        const tx = db.transaction([...tables, 'operationReceipts'], changes ? 'readwrite' : 'readonly');
        const receipts = tx.objectStore('operationReceipts');
        const snapshot = {} as Snapshot;
        let result: Counts | undefined;
        let reason = '资料已变化、编号重复或可用空间不足，未导入，请重新核对';
        tx.onabort = () => reject(Error(reason));
        tx.oncomplete = () => resolve({ snapshot, result });
        if (operation) {
          const prior = receipts.get(operation.opId);
          prior.onsuccess = () => {
            const row = prior.result;
            if (!row) return;
            if (
              row.kind !== 'DIRECTORY' ||
              row.workspaceId !== workspaceId ||
              row.requestDigest !== operation.requestDigest ||
              !row.counts
            ) {
              reason = '操作号不匹配，无法继续';
              tx.abort();
              return;
            }
            result = row.counts;
          };
        }
        let pending = tables.length;
        for (const name of tables) {
          const read = tx.objectStore(name).index('workspaceId').getAll(workspaceId);
          read.onsuccess = () => {
            snapshot[name] = read.result;
            if (--pending || !changes || result) return;
            if (
              !operation ||
              !counts ||
              !expected ||
              tables.some((t) => JSON.stringify(snapshot[t]) !== JSON.stringify(expected[t]))
            ) {
              tx.abort();
              return;
            }
            const known = new Map(tables.map((t) => [t, new Set(snapshot[t].map((r) => r.id))]));
            for (const { table, row } of changes) {
              if (row.workspaceId !== workspaceId || !known.has(table)) {
                tx.abort();
                return;
              }
              const store = tx.objectStore(table);
              if (known.get(table)!.has(row.id)) store.put(row);
              else store.add(row);
            }
            receipts.add({
              id: operation.opId,
              kind: 'DIRECTORY',
              workspaceId,
              requestDigest: operation.requestDigest,
              counts,
              committedAt: Date.now(),
            });
            result = counts;
          };
        }
      } catch {
        reject(Error('资料库版本异常，请重新启动'));
      } finally {
        db.close();
      }
    };
  });
}

export async function directoryData(web: WebContents, req: Transaction) {
  const payload = JSON.stringify(JSON.stringify(req));
  const code = '(' + directoryTransaction.toString() + ')(JSON.parse(' + payload + '))';
  return (await web.executeJavaScriptInIsolatedWorld(190, [{ code }])) as Awaited<
    ReturnType<typeof directoryTransaction>
  >;
}

type Turn = { role: 'user' | 'assistant'; content: string };
type HistoryRecord = { sessionId: string; endpoint: string; turns: Turn[] };
const DB = 'copywriting-workbench-web-history-v1';
const STORE = 'sessions';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'sessionId' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('无法读取浏览器会话历史'));
  });
}

export async function readScopedHistory(sessionId: string, endpoint: string): Promise<Turn[]> {
  const db = await open();
  const record = await new Promise<HistoryRecord | undefined>((resolve, reject) => {
    const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(sessionId);
    request.onsuccess = () => resolve(request.result as HistoryRecord | undefined);
    request.onerror = () => reject(request.error);
  }).finally(() => db.close());
  if (record?.endpoint === endpoint) return record.turns;
  // Endpoint switches discard the prior transcript, even if the user switches back later.
  await writeScopedHistory(sessionId, endpoint, []);
  return [];
}

export async function writeScopedHistory(sessionId: string, endpoint: string, turns: Turn[]): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put({ sessionId, endpoint, turns: turns.slice(-24) } satisfies HistoryRecord);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  }).finally(() => db.close());
}

export async function removeScopedHistory(sessionId: string): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(sessionId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  }).finally(() => db.close());
}

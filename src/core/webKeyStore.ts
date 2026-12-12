const DB_NAME = 'copywriting-workbench-web-secrets-v1';
const STORE = 'secret';
const VALUE_ID = 'encrypted-api-key';

type SecretRecord = {
  id: string;
  endpoint: string;
  key: CryptoKey;
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: ArrayBuffer;
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('无法访问浏览器安全存储'));
  });
}

async function get(id: string): Promise<SecretRecord | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(id);
    request.onsuccess = () => { db.close(); resolve(request.result as SecretRecord | undefined); };
    request.onerror = () => { db.close(); reject(request.error); };
  });
}

async function put(record: SecretRecord): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(record);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
    tx.onabort = () => { db.close(); reject(tx.error); };
  });
}

export async function saveBrowserApiKey(value: string, endpoint: string): Promise<void> {
  if (!crypto.subtle) throw new Error('请从 HTTPS 或本机地址打开工作台后绑定 Key。');
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoder = new TextEncoder();
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(endpoint) }, key, encoder.encode(value)
  );
  await put({ id: VALUE_ID, endpoint, key, iv, ciphertext });
}

export async function loadBrowserApiKey(endpoint: string): Promise<string> {
  if (!crypto.subtle) return '';
  const record = await get(VALUE_ID);
  if (!record || record.endpoint !== endpoint) return '';
  try {
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: record.iv, additionalData: new TextEncoder().encode(endpoint) },
      record.key, record.ciphertext
    );
    return new TextDecoder().decode(plaintext);
  } catch {
    return '';
  }
}


import type { WebContents } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { extraStores, originalStores, type Project, type Scope } from '../src/core/project';

const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
async function exists(file: string) {
  try {
    await fs.lstat(file);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
}
async function tree(dir: string, copy?: string): Promise<string> {
  const stat = await fs.lstat(dir);
  if (stat.isSymbolicLink()) throw Error('资料目录包含链接，升级已中止');
  if (stat.isFile()) {
    // Chromium LOCK is an empty advisory lock, never part of a data record.
    const bytes = await fs.readFile(dir);
    if (copy) await fs.writeFile(copy, bytes, { flag: 'wx', mode: 0o600 });
    return hash(bytes);
  }
  if (!stat.isDirectory()) throw Error('资料目录类型无效');
  if (copy) await fs.mkdir(copy, { mode: 0o700 });
  const items = [];
  for (const name of (await fs.readdir(dir)).sort()) {
    items.push([name, await tree(path.join(dir, name), copy && path.join(copy, name))]);
  }
  return hash(JSON.stringify(items));
}

// Called after single instance lock, before any browser window or key rotation.
export async function prepareUpgrade(dir: string) {
  const raw = path.join(dir, 'workbench-private.json');
  const db = path.join(dir, 'IndexedDB');
  const marker = path.join(dir, 'upgrade-v3.pending');
  const present = await exists(raw);
  const bytes = present ? await fs.readFile(raw) : Buffer.from('');
  const config = present ? JSON.parse(bytes.toString('utf8')) : {};
  if (!config || typeof config !== 'object' || Array.isArray(config) || config.schemaVersion > 3)
    throw Error('私有配置格式无效');
  if (config.schemaVersion === 3) {
    if (!Array.isArray(config.projectRegistry)) throw Error('项目清单无效');
    return;
  }
  if (await exists(marker)) {
    const plan = JSON.parse(await fs.readFile(marker, 'utf8'));
    if (
      !/^backup-v3-[a-f0-9-]{36}$/.test(plan.folder) ||
      hash(bytes) !== plan.rawHash ||
      (await tree(path.join(dir, plan.folder))) !== plan.backupHash
    )
      throw Error('升级备份摘要不符');
    return;
  }
  if (!present && !(await exists(db))) return;
  const folder = 'backup-v3-' + randomUUID();
  const dest = path.join(dir, folder);
  await fs.mkdir(dest, { mode: 0o700 });
  for (const file of [raw, db]) {
    if (!(await exists(file))) continue;
    const target = path.join(dest, path.basename(file));
    const before = await tree(file, target);
    if (before !== (await tree(target)) || before !== (await tree(file))) throw Error('备份校验失败');
  }
  const manifest = { folder, rawHash: hash(bytes), backupHash: await tree(dest) };
  const temp = marker + '.' + randomUUID();
  await fs.writeFile(temp, JSON.stringify(manifest), { flag: 'wx', mode: 0o600 });
  await fs.rename(temp, marker);
}

export type PendingEdit = { opId: string; requestDigest: string; row: Project; expected: number };
type Request = {
  kind: 'verify' | 'backup' | 'edit';
  id?: string;
  edit?: PendingEdit;
  tables: string[];
  upgrade?: boolean;
  onlyDrafts?: boolean;
};
// Runs in an isolated world. No runtime closure, renderer callbacks or dynamic table names from IPC.
function run(req: Request) {
  return new Promise<any>((resolve, reject) => {
    const open = indexedDB.open('copywriting-workbench-v1');
    open.onerror = () => reject(Error('无法打开原库'));
    open.onupgradeneeded = () => open.transaction?.abort();
    open.onsuccess = () => {
      const db = open.result;
      if (db.version !== 30 || req.tables.some((t) => !db.objectStoreNames.contains(t))) {
        db.close();
        reject(Error('升级未完成'));
        return;
      }
      const tx = db.transaction(
        req.kind === 'edit' ? ['workspaces', 'operationReceipts'] : req.tables,
        req.kind === 'edit' ? 'readwrite' : 'readonly',
      );
      const out: Record<string, any> = {};
      tx.oncomplete = () => {
        db.close();
        resolve(out);
      };
      tx.onabort = () => {
        db.close();
        reject(Error('资料校验失败，已中止'));
      };
      if (req.kind === 'edit') {
        const edit = req.edit!;
        const store = tx.objectStore('workspaces');
        const receipts = tx.objectStore('operationReceipts');
        const receipt = receipts.get(edit.opId);
        receipt.onsuccess = () => {
          if (receipt.result) {
            if (
              receipt.result.requestDigest !== edit.requestDigest ||
              receipt.result.workspaceId !== edit.row.id
            )
              tx.abort();
            return;
          }
          const q = store.get(edit.row.id);
          q.onsuccess = () => {
            if ((q.result?.revision ?? 0) !== edit.expected) {
              tx.abort();
              return;
            }
            store.put(edit.row);
            receipts.add({
              id: edit.opId,
              workspaceId: edit.row.id,
              kind: 'PROJECT',
              requestDigest: edit.requestDigest,
              committedAt: Date.now(),
            });
          };
        };
        return;
      }
      for (const table of req.tables) {
        const store = tx.objectStore(table);
        if (req.kind === 'verify' && table !== 'workspaces') {
          const q = store.count();
          q.onsuccess = () => {
            out[table] = q.result;
          };
          if (table === 'operationReceipts' && req.upgrade) {
            const check = store.get('upgrade-v3');
            check.onsuccess = () => {
              out.migration = check.result?.counts;
            };
          }
          if (req.upgrade && ['sessions', 'knowledgeBases'].includes(table)) {
            const all = store.openCursor();
            const mapping: Record<string, string> = Object.create(null);
            out[table + 'Map'] = mapping;
            all.onsuccess = () => {
              const c = all.result;
              if (!c) return;
              mapping[c.value.id] = c.value.workspaceId;
              c.continue();
            };
          }
        } else {
          const q = req.id
            ? table === 'workspaces'
              ? store.getAll(req.id)
              : store.index('workspaceId').getAll(req.id)
            : store.getAll();
          q.onsuccess = () => {
            out[table] = q.result;
          };
        }
      }
    };
  });
}
export async function projectStorage(wc: WebContents, req: Omit<Request, 'tables'>) {
  const input = {
    ...req,
    tables: req.onlyDrafts ? ['draftAssets'] : [...originalStores, ...extraStores],
  };
  const result = await wc.executeJavaScriptInIsolatedWorld(178, [
    { code: '(' + run.toString() + ')(' + JSON.stringify(input) + ')' },
  ]);
  if (req.kind === 'verify' && result.migration) {
    for (const name of originalStores)
      if (result[name] !== result.migration[name]) throw Error('原表数量不符，已暂停升级');
  }
  return result;
}

function inside(candidate: string, base: string) {
  const key = (value: string) => path.resolve(value).normalize('NFC').toLowerCase();
  const rel = path.relative(key(base), key(candidate));
  return !rel || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
}
export async function writeNewFile(
  file: string,
  bytes: Buffer,
  protectedRoots: () => string[],
  check: () => void,
) {
  if (!path.isAbsolute(file) || /^[/\\]{2}/.test(file) || /[:]/.test(path.basename(file)))
    throw Error('请选择本地文件');
  const parent = path.dirname(file);
  const real = await fs.realpath(parent);
  const stat = await fs.stat(real);
  const target = path.join(real, path.basename(file));
  const validate = async () => {
    const now = await fs.stat(parent);
    if (now.dev !== stat.dev || now.ino !== stat.ino || (await fs.realpath(parent)) !== real)
      throw Error('保存目录已变化');
    for (const root of protectedRoots()) {
      if (inside(real, root) || inside(real, await fs.realpath(root).catch(() => root)))
        throw Error('请另选目录，不能写入关联资料或应用数据区');
    }
    if (await exists(target)) throw Error('文件已存在，请换一个文件名另存');
    check();
  };
  await validate();
  const temp = path.join(real, '.save-' + randomUUID());
  const handle = await fs.open(temp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await validate();
    await fs.link(temp, target);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

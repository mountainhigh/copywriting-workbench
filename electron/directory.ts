import { app, dialog, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Scope } from '../src/core/project';
import { parseDocument, type ParseIssue } from '../src/core/directory';
import type {
  DirectoryRequest,
  DirectoryStatus,
  ParsedRow,
  PreviewPage,
  Scan,
} from '../src/types/directory';
import { scanDirectory, readSelected, type FileScan } from './directoryFiles';
import {
  directoryData,
  type Change,
  type Counts,
  type Operation,
  type Snapshot,
} from './directoryData';
import {
  sources,
  compareImport,
  digest,
  prepareChanges,
  totals,
  detachChanges,
  type Comparison,
  type DocumentInfo,
} from './directoryDiff';

type Binding = {
  id: string;
  root: string;
  identity: string;
  setId: string;
  docs: Record<string, string>;
  updatedAt: number;
  pending?: Operation & { previous: Binding | null; detach: boolean };
};
type Host = {
  handle: (channel: string, fn: (event: IpcMainInvokeEvent, ...args: any[]) => any) => void;
  window: () => BrowserWindow;
  license: () => Promise<void>;
  currentScope: () => Scope;
  bindings: () => Record<string, Binding>;
  saveBinding: (workspaceId: string, binding: Binding | null) => Promise<void>;
};
type Session = {
  epoch: string;
  handle: string;
  until: number;
  scan: FileScan;
  missing: string[];
  preview?: { id: string; hash: string; before: Snapshot; comparison: Comparison };
};
const keys = {
  status: '',
  pick: '',
  refresh: '',
  progress: '',
  cancel: '',
  inspect: 'handle id',
  preview: 'handle setId files',
  page: 'previewId offset filter',
  commit: 'previewId digest opId skip candidates resolutions',
  detach: 'id updatedAt opId',
};
const stale = '预览已失效或资料已变更，请重新检查更新';
const uuid = () => randomUUID();
const valid = (v: unknown) => typeof v === 'string' && /^[a-f0-9-]{36}$/.test(v);
function ensure(value: unknown, msg = '目录操作参数无效'): asserts value {
  if (!value) throw Error(msg);
}
function shape(v: unknown, keys: string) {
  ensure(
    !!v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      Object.keys(v).every((k) => keys.split(' ').includes(k)),
  );
}
const scanVersion = (s: FileScan) =>
  digest([s.identity, s.complete, s.files.map((f) => [f.label, f.identity]), [...s.skipped].sort()]);
const ttl = 10 * 60 * 1000;
export function registerDirectory(host: Host) {
  let session: Session | undefined,
    busy = false,
    locked = false,
    progress = '',
    owner = '',
    ctrl: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout>;
  function clear() {
    clearTimeout(timer);
    session = undefined;
  }
  function renew(s: Session) {
    clearTimeout(timer);
    s.until = Date.now() + ttl;
    timer = setTimeout(() => {
      if (!busy && s === session) clear();
    }, ttl);
    timer.unref();
  }
  host.handle('directory:action', async (_event, raw: DirectoryRequest & { requestId: string }) => {
    const scope = host.currentScope(),
      ws = scope.workspaceId,
      epoch = scope.epoch;
    ensure(
      scope.entityMode === 'PERSONAL' && raw && valid(raw.requestId) && Object.hasOwn(keys, raw.action),
    );
    const { requestId, ...q } = raw;
    shape(q, 'action ' + keys[q.action]);
    if (q.action === 'progress')
      return owner === epoch ? { progress, locked } : { progress: '', locked: false };
    if (q.action === 'cancel') {
      if (!locked && owner === epoch) {
        ctrl?.abort();
        clear();
      }
      return;
    }
    ensure(!busy, '正在处理目录，请稍候');
    if (session?.epoch !== epoch) clear();
    busy = true;
    owner = epoch;
    progress = '准备资料';
    const controller = new AbortController();
    ctrl = controller;
    const signal = controller.signal;
    function check() {
      const s = host.currentScope();
      ensure(s.epoch === epoch && s.workspaceId === ws && !signal.aborted, '操作已取消或已切换项目');
    }
    const web = host.window().webContents;
    const snapshot = async () => {
      const s = (await directoryData(web, { workspaceId: ws })).snapshot;
      check();
      return s;
    };
    const probe = async (operation: Operation) => {
      const r = await directoryData(web, { workspaceId: ws, operation, probe: true });
      check();
      return r.result;
    };
    async function settle() {
      const b = host.bindings()[ws];
      if (!b?.pending) return;
      const { pending, ...current } = b;
      const committed = await probe({ opId: pending.opId, requestDigest: pending.requestDigest });
      await host.saveBinding(ws, committed ? (pending.detach ? null : current) : pending.previous);
      check();
    }
    async function commit(
      operation: Operation,
      expected: Snapshot,
      changes: Change[],
      counts: Counts,
      next: Binding | null,
    ) {
      check();
      locked = true;
      progress = '正在保存，请勿关闭工作台';
      const previous = host.bindings()[ws] || null;
      if (next || previous)
        await host.saveBinding(ws, {
          ...(next || previous!),
          pending: { ...operation, previous, detach: !next },
        });
      check();
      try {
        await directoryData(web, { workspaceId: ws, operation, expected, changes, counts });
      } finally {
        check();
        await settle();
        clear();
      }
      return counts;
    }
    async function scan(root: string) {
      const others = Object.entries(host.bindings())
        .filter(([id]) => id !== ws)
        .flatMap(([, b]) => [b?.root, b?.pending?.previous?.root].filter((s): s is string => !!s));
      const result = await scanDirectory(
        root,
        [app.getPath('userData'), app.getPath('appData'), app.getPath('exe')],
        others,
        signal,
        (n) => {
          progress = '已检查 ' + n + ' 个目录条目';
        },
      );
      check();
      return result;
    }
    try {
      if (!['detach', 'status'].includes(q.action)) await host.license();
      check();
      await settle();
      const b = host.bindings()[ws];
      if (q.action === 'status') {
        const s = await snapshot();
        return {
          name: b && path.basename(b.root),
          id: b?.id,
          updatedAt: b?.updatedAt,
          sets: sources(s),
          batches: s.importBatches
            .sort((a, b) => b.createdAt - a.createdAt)
            .map((x) => ({ createdAt: x.createdAt, counts: x.counts })),
        } satisfies DirectoryStatus;
      }
      let op: Operation | undefined;
      if (q.action === 'detach' || q.action === 'commit') {
        ensure(valid(q.opId));
        op = { opId: q.opId, requestDigest: digest(q) };
        const replay = await probe(op);
        if (replay) return replay;
      }
      if (q.action === 'detach') {
        ensure(b && b.id === q.id && b.updatedAt === q.updatedAt, stale);
        const prompt = await dialog.showMessageBox(host.window(), {
          type: 'warning',
          message: '解除目录关联？',
          detail:
            '停止读取此目录，清除路径缓存与本项目的资料外发许可。保留本机副本、您的文稿和原目录。',
          buttons: ['取消', '解除关联'],
          defaultId: 0,
          cancelId: 0,
        });
        check();
        if (prompt.response !== 1) return null;
        clear();
        const before = await snapshot();
        return await commit(op!, before, detachChanges(before, b.setId), { DETACH: 1 }, null);
      }
      if (q.action === 'pick' || q.action === 'refresh') {
        clear();
        ensure(q.action === 'pick' ? !b : !!b, '请先刷新目录状态');
        let root = b?.root;
        if (q.action === 'pick') {
          const picked = await dialog.showOpenDialog(host.window(), {
            title: '选择资料目录（仅限本机，只读）',
            properties: ['openDirectory', 'dontAddToRecent'],
          });
          check();
          if (picked.canceled || !picked.filePaths.length) return null;
          root = picked.filePaths[0];
        }
        progress = '检查目录权限和路径';
        const s = await scan(root);
        ensure(!b || s.identity === b.identity, '关联目录已被替换，请解除后重新核认来源');
        const docs = sources(await snapshot()).find((x) => x.id === b?.setId)?.docs || [];
        const byLabel = new Map(
          docs.flatMap((d) => (b?.docs[d.id] ? [[b.docs[d.id], d] as const] : [])),
        );
        const files = s.files.map(({ identity, ...f }) => {
          const match = byLabel.get(f.label);
          return { ...f, docId: match?.id, mapping: match?.mapping };
        });
        const missing = docs.filter((d) => b?.docs[d.id] && !files.some((f) => f.docId === d.id));
        session = { epoch, handle: uuid(), scan: s, until: 0, missing: missing.map((d) => d.id) };
        renew(session);
        return {
          handle: session.handle,
          name: path.basename(root),
          sourceSetId: b?.setId,
          missing,
          files,
          skipped: s.skipped,
          complete: s.complete,
        } satisfies Scan;
      }
      const s = session;
      ensure(s && s.until > Date.now(), stale);
      if (q.action === 'inspect') {
        ensure(q.handle === s.handle, stale);
        const file = s.scan.files.find((f) => f.id === q.id);
        ensure(file, stale);
        const result = await readSelected(s.scan, file, signal);
        check();
        return result;
      }
      if (q.action === 'preview') {
        ensure(
          q.handle === s.handle && Array.isArray(q.files) && q.files.length <= s.scan.files.length,
          stale,
        );
        s.preview = undefined;
        ensure(q.files.length > 0 || (b && s.missing.length), '请先选择需要解析的文件');
        const before = await snapshot(),
          setId = q.setId || uuid();
        const prior = sources(before).find((x) => x.id === setId);
        ensure((!b || b.setId === setId) && (!q.setId || prior), stale);
        const docs: DocumentInfo[] = [],
          rows: ParsedRow[] = [],
          issues: ParseIssue[] = [];
        let size = 0;
        for (const selected of q.files) {
          shape(selected, 'id docId maps');
          const f = s.scan.files.find((x) => x.id === selected.id);
          const docId = selected.docId || uuid();
          ensure(
            f && !docs.some((d) => d.fileId === f.id || d.id === docId),
            '文件或来源重复，请逐一核对',
          );
          ensure(!selected.docId || prior?.docs.some((d) => d.id === docId), stale);
          ensure(
            Array.isArray(selected.maps) && selected.maps.length > 0 && selected.maps.length <= 100,
            '每个文件可设置 1 至 100 段映射',
          );
          ensure(
            !f.navigation || selected.maps.every((m) => ['REFERENCE', 'IGNORE'].includes(m.kind)),
            '导航文件仅能作为本地参考',
          );
          size += f.size;
          ensure(size <= 32 * 1024 * 1024, '选中文件超过 32 MiB，请分批导入');
          progress = '解析文件 ' + (docs.length + 1) + ' / ' + q.files.length;
          const { text, digest: bytes } = await readSelected(s.scan, f, signal);
          check();
          const d = {
            id: docId,
            title: path.basename(f.label),
            digest: bytes,
            mapping: selected.maps,
            fileId: f.id,
          };
          const parsed = parseDocument({
            fileId: f.id,
            docId,
            name: d.title,
            raw: text,
            maps: d.mapping,
          });
          if (f.navigation) for (const r of parsed.rows) r.restricted = true;
          ensure(
            parsed.rows.length + parsed.issues.length + rows.length + issues.length <= 5000,
            '超过 5000 条，请缩小范围',
          );
          docs.push(d);
          rows.push(...parsed.rows);
          issues.push(...parsed.issues);
        }
        const missing = s.missing.filter((id) => !docs.some((d) => d.id === id));
        const complete =
          !!b &&
          s.scan.complete &&
          !s.scan.files.some(
            (f) =>
              !f.navigation &&
              !docs.some((d) => d.fileId === f.id) &&
              !Object.values(b.docs).includes(f.label),
          );
        const comparison = compareImport(before, setId, docs, rows, issues, missing, complete);
        ensure(comparison.entries.length <= 5000, '超过 5000 项，请缩小范围');
        const id = uuid();
        s.preview = {
          id,
          hash: digest([ws, id, setId, docs, comparison.entries.map((r) => r.view.id)]),
          before,
          comparison,
        };
        renew(s);
      }
      const p = s.preview;
      ensure(p && ('previewId' in q ? q.previewId === p.id : q.action === 'preview'), stale);
      if (q.action === 'preview' || q.action === 'page') {
        const offset = q.action === 'page' ? q.offset : 0,
          filter = q.action === 'page' ? q.filter : '';
        ensure(
          Number.isSafeInteger(offset) &&
            offset >= 0 &&
            offset <= 5000 &&
            (!filter || (typeof filter === 'string' && filter.length < 20)),
        );
        const views = p.comparison.entries.map((e) => e.view),
          filtered = views.filter((v) => !filter || v.status === filter);
        return {
          id: p.id,
          digest: p.hash,
          counts: totals(views),
          rows: filtered.slice(offset, offset + 20),
          total: filtered.length,
        } satisfies PreviewPage;
      }
      ensure(q.action === 'commit' && q.digest === p.hash, stale);
      const { changes, counts, used } = prepareChanges(ws, p.comparison, q);
      progress = '重新核验目录和内容';
      const now = await scan(s.scan.root);
      ensure(scanVersion(now) === scanVersion(s.scan), stale);
      const locations = { ...b?.docs };
      for (const d of p.comparison.docs) {
        const f = s.scan.files.find((x) => x.id === d.fileId)!;
        const next = now.files.find((x) => x.label === f.label)!;
        ensure((await readSelected(now, next, signal)).digest === d.digest, stale);
        if (used.has(d.id)) {
          for (const [id, label] of Object.entries(locations))
            if (label === f.label) delete locations[id];
          locations[d.id] = f.label;
        }
      }
      await host.license();
      check();
      ensure(s.until > Date.now(), stale);
      if (!changes.length && b && digest(b.docs) === digest(locations)) {
        locked = true;
        await directoryData(web, {
          workspaceId: ws,
          operation: op,
          expected: p.before,
          changes,
          counts,
        });
        check();
        clear();
        return counts;
      }
      return await commit(op!, p.before, changes, counts, {
        id: b?.id || uuid(),
        root: now.root,
        identity: now.identity,
        setId: p.comparison.setId,
        docs: locations,
        updatedAt: Date.now(),
      });
    } catch (e) {
      if (signal.aborted) throw Error('已取消，未导入');
      if (
        (e as NodeJS.ErrnoException)?.code ||
        !(e instanceof Error) ||
        /([a-z]:[\\/]|\/Users\/|\/home\/|\\{2})/i.test(e.message)
      )
        throw Error('目录或文件不可用，请检查本机路径、访问权限和文件是否已变更。保留上次快照');
      throw e;
    } finally {
      progress = '';
      busy = false;
      locked = false;
      ctrl = undefined;
      if (session && session.until <= Date.now()) clear();
    }
  });
}

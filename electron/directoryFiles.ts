import { constants } from 'node:fs';
import { lstat, open, opendir, realpath, statfs } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import os from 'node:os';
import type { FileInfo } from '../src/types/directory';

export const maxFile = 4 * 1024 * 1024;
export const hash = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex');
const isWin = process.platform === 'win32';
const fold = (s: string) => s.normalize('NFC').toLowerCase();
function inside(parent: string, file: string) {
  const rel = path.relative(fold(parent), fold(file));
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}
const samePath = (a: string, b: string) => (isWin ? a.toLowerCase() === b.toLowerCase() : a === b);
const invalid = () => Error('目录或文件身份已变化、路径不安全或不可访问，请重新扫描');
export type FileEntry = FileInfo & { identity: string };
export type FileScan = {
  root: string;
  identity: string;
  files: FileEntry[];
  skipped: string[];
  complete: boolean;
};
const identity = (st: { dev: bigint; ino: bigint }) => st.dev + ':' + st.ino;
const snapshot = (st: { dev: bigint; ino: bigint; size: bigint; ctimeNs: bigint; mtimeNs: bigint }) =>
  [identity(st), st.size, st.ctimeNs, st.mtimeNs].join(':');
const privateName =
  /^(?:\.|node_modules$|vendor$|target$|dist$|build$|__pycache__$|agents\.md$|gemini\.md$|claude\.md$|(?:secrets?|credentials?|passwords?|id_rsa|private[-_]?key|config)\.|~\$)/i;
const navigation = /^(?:readme|index|目录|索引)\.(?:md|txt)$/i;

// Node's Windows stat does not expose the hidden and reparse attributes or mapped
// drive types. Ask the local OS for these flags only, never for document content.
// Absolute paths are passed as data, not interpolated into executable commands.
async function windowsFlags(root: string, signal: AbortSignal) {
  const blocked = new Set<string>();
  if (!isWin) return blocked;
  const script = String.raw`
$ErrorActionPreference='Stop'
$root=$env:CW_SCAN_DIRECTORY
if([IO.DriveInfo]::new([IO.Path]::GetPathRoot($root)).DriveType -ne [IO.DriveType]::Fixed){exit 1}
$p=[IO.DirectoryInfo]::new($root)
while($p.Parent){
 if(([int]$p.Attributes -band 1024) -or ($p.FullName -eq $root -and ([int]$p.Attributes -band 6))){exit 2}
 $p=$p.Parent
}
$script:count=0
function Get-DirectoryAttributes([string]$dir,[int]$depth){
 foreach($path in [IO.Directory]::EnumerateFileSystemEntries($dir)){
  $script:count++
  if($script:count -gt 2000){Write-Output 'LIMIT';exit 0}
  $flags=[int][IO.File]::GetAttributes($path)
  if(($flags -band 1030) -or ([IO.Path]::GetFileName($path) -match '^(\.|node_modules$|vendor$|target$|dist$|build$|__pycache__$)')){
   [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($path))
  }elseif(($flags -band 16) -and ($depth -lt 8)){
   Get-DirectoryAttributes $path ($depth + 1)
  }
 }
}
Get-DirectoryAttributes $root 0
`;
  const exe = path.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  try {
    const { stdout } = await promisify(execFile)(
      exe,
      ['-NoProfile', '-NonInteractive', '-Command', script],
      {
        windowsHide: true,
        signal,
        timeout: 15000,
        maxBuffer: 2 * 1024 * 1024,
        env: {
          SystemRoot: process.env.SystemRoot,
          TEMP: process.env.TEMP,
          PATH: process.env.PATH,
          CW_SCAN_DIRECTORY: root,
        },
      },
    );
    for (const line of stdout.split(/\r?\n/).filter(Boolean)) {
      if (line === 'LIMIT') throw Error('超过扫描数量限制');
      blocked.add(fold(Buffer.from(line, 'base64').toString('utf8')));
    }
  } catch {
    throw Error('无法确认本机目录属性，请选择较小的本地普通文件夹');
  }
  return blocked;
}

async function checkPath(file: string) {
  let p = path.parse(file).root;
  for (const name of file.slice(p.length).split(path.sep).filter(Boolean)) {
    p = path.join(p, name);
    const st = await lstat(p, { bigint: true });
    if (st.isSymbolicLink() || !st.ino) throw invalid();
  }
  if (!samePath(await realpath(file), file)) throw invalid();
}

export async function checkRoot(selected: string, protectedPaths: string[], bindings: string[]) {
  if (!path.isAbsolute(selected) || /^[/\\]{2}|^\\\\[?.]\\/.test(selected)) throw invalid();
  const root = path.resolve(selected);
  const home = os.homedir();
  const reserved = isWin
    ? [
        process.env.SystemRoot,
        process.env.ProgramFiles,
        process.env.ProgramData,
        process.env['ProgramFiles(x86)'],
        process.env.APPDATA,
        process.env.LOCALAPPDATA,
      ]
    : [
        '/etc',
        '/private/etc',
        '/System',
        '/bin',
        '/dev',
        '/proc',
        '/sys',
        '/usr',
        '/Library',
        '/Network',
        '/net',
        '/Volumes',
        '/Applications',
        path.join(home, 'Library'),
      ];
  const overlaps = (x: string) => inside(root, x) || inside(x, root);
  if (
    root === path.parse(root).root ||
    inside(root, home) ||
    [...reserved, ...protectedPaths, ...bindings].some((x) => !!x && overlaps(x))
  )
    throw invalid();
  if (isWin && !/^[A-Za-z]:\\/.test(root)) throw invalid();
  if (!isWin) {
    const fs = await statfs(root);
    if ([0x6969, 0xff534d42, 0xfe534d42, 0x517b, 0x65735546].includes(fs.type >>> 0)) throw invalid();
  }
  await checkPath(root);
  const dir = await lstat(root, { bigint: true });
  if (!dir.isDirectory()) throw invalid();
  return { root, identity: identity(dir) };
}

export async function scanDirectory(
  selected: string,
  protectedPaths: string[],
  bindings: string[],
  signal: AbortSignal,
  progress: (n: number) => void = () => {},
): Promise<FileScan> {
  const resolved = await checkRoot(selected, protectedPaths, bindings);
  const { root } = resolved;
  const blocked = await windowsFlags(root, signal);
  const files: FileEntry[] = [],
    skipped: string[] = [];
  let complete = true,
    visited = 0;
  const rootDevice = (await lstat(root, { bigint: true })).dev;
  async function walk(current: string, depth: number) {
    signal.throwIfAborted();
    await checkPath(current);
    const names = new Set<string>();
    for await (const entry of await opendir(current)) {
      signal.throwIfAborted();
      if (++visited > 2000) throw Error('超过 2000 个目录条目，请缩小扫描范围');
      if (visited % 25 === 0) progress(visited);
      const full = path.join(current, entry.name);
      const relative = path.relative(root, full);
      const key = fold(entry.name);
      const skip = (reason: string) => skipped.push(relative + ' · ' + reason);
      if (names.has(key)) throw Error('目录内存在大小写或 Unicode 名称冲突，请核对后继续');
      names.add(key);
      if (!inside(root, full) || !relative || entry.name.includes(':')) throw invalid();
      if (privateName.test(entry.name)) {
        skip('隐藏或保留项');
        continue;
      }
      if (blocked.has(fold(full)) || entry.isSymbolicLink()) {
        skip('隐藏或链接');
        complete = false;
        continue;
      }
      const st = await lstat(full, { bigint: true }).catch(() => null);
      if (!st || st.isSymbolicLink() || !st.ino || st.dev !== rootDevice) {
        skip('无法确认身份');
        complete = false;
        continue;
      }
      if (st.isDirectory()) {
        if (depth >= 8) {
          skip('深度超过 8 层');
          complete = false;
          continue;
        }
        await walk(full, depth + 1);
      } else if (!st.isFile() || !/\.md$|\.txt$/i.test(entry.name)) {
        skip('仅支持 MD 和 TXT');
      } else if (st.size > maxFile || st.nlink !== 1n) {
        skip(st.size > maxFile ? '超过 4 MiB' : '多硬链接');
        complete = false;
      } else {
        files.push({
          id: randomUUID(),
          label: relative,
          size: Number(st.size),
          identity: snapshot(st),
          navigation: navigation.test(entry.name),
        });
      }
    }
  }
  await walk(root, 0);
  progress(visited);
  if (identity(await lstat(root, { bigint: true })) !== resolved.identity) throw invalid();
  return {
    ...resolved,
    files: files.sort((a, b) => a.label.localeCompare(b.label)),
    skipped,
    complete,
  };
}

export async function readSelected(scan: FileScan, file: FileEntry, signal: AbortSignal) {
  signal.throwIfAborted();
  const full = path.join(scan.root, file.label);
  if (!inside(scan.root, full) || !scan.files.includes(file)) throw invalid();
  const verify = async () => {
    await checkPath(full);
    const st = await lstat(full, { bigint: true });
    if (
      !st.isFile() ||
      st.nlink !== 1n ||
      snapshot(st) !== file.identity ||
      st.size > maxFile ||
      identity(await lstat(scan.root, { bigint: true })) !== scan.identity
    )
      throw invalid();
  };
  await verify();
  const fd = await open(
    full,
    constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0),
  );
  try {
    if (snapshot(await fd.stat({ bigint: true })) !== file.identity) throw invalid();
    await verify();
    const bytes = Buffer.alloc(file.size + 1);
    let size = 0;
    while (size < bytes.length) {
      signal.throwIfAborted();
      const part = await fd.read(bytes, size, bytes.length - size, size);
      if (!part.bytesRead) break;
      size += part.bytesRead;
    }
    if (size !== file.size || snapshot(await fd.stat({ bigint: true })) !== file.identity)
      throw invalid();
    await verify();
    const data = bytes.subarray(0, size);
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(data);
    } catch {
      throw Error('仅支持 UTF-8 文本，请转换编码后重试');
    }
    if (text.includes('\0') || /-----BEGIN [^\n]*PRIVATE KEY-----/.test(text))
      throw Error('含二进制内容或私钥，不可导入');
    return { text, digest: hash(data) };
  } finally {
    await fd.close();
  }
}

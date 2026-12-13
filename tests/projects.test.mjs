import { test, after } from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdir, readFile, writeFile, mkdtemp, readdir, link, symlink } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
});
after(() => vite.close());
const { prepareUpgrade, writeNewFile } = await vite.ssrLoadModule('/electron/projects.ts');
const { enterScope, assertCurrent, projectName, workspace, defaults } =
  await vite.ssrLoadModule('/src/core/project.ts');
const temporary = () => mkdtemp(join(tmpdir(), 'cw-isolation-'));
test('S01/S02 项目身份按 ID 与代次校验，切回同一项目旧授权仍失效', () => {
  const a = { entityMode: 'PERSONAL', workspaceId: crypto.randomUUID(), epoch: '1' };
  enterScope(a);
  assert.equal(workspace('PERSONAL'), a.workspaceId);
  assert.equal(workspace('ENTERPRISE'), 'local-enterprise');
  enterScope({ ...a, workspaceId: crypto.randomUUID(), epoch: '2' });
  assert.throws(() => assertCurrent(a));
  enterScope({ ...a, epoch: '3' });
  assert.throws(() => assertCurrent(a));
  assert.equal(defaults().length, 2);
  assert.equal(projectName('  Ａ    B ').nameKey, projectName('a b').nameKey);
  for (const name of ['', '\n', 'a'.repeat(33), null, {}]) assert.throws(() => projectName(name));
});
test('M02/M02b 原始字节备份、断点恢复、摘要异常中止和损坏配置保护', async () => {
  const dir = await temporary(),
    file = join(dir, 'workbench-private.json');
  const raw = JSON.stringify(
    {
      history: {
        test: Array.from({ length: 36 }, (_, i) => ({
          role: i % 2 ? 'assistant' : 'user',
          content: '字'.repeat(60010),
        })),
      },
      unknown: [null, 17],
    },
    null,
    2,
  );
  await mkdir(join(dir, 'IndexedDB'));
  await writeFile(join(dir, 'IndexedDB', 'records'), 'test');
  await writeFile(file, raw);
  await prepareUpgrade(dir);
  await prepareUpgrade(dir);
  const folders = (await readdir(dir)).filter((name) => name.startsWith('backup-v3-'));
  assert.equal(folders.length, 1);
  const backup = join(dir, folders[0]);
  assert.ok((await readFile(join(backup, 'workbench-private.json'), 'utf8')) === raw);
  await writeFile(join(backup, 'IndexedDB', 'records'), 'changed');
  await assert.rejects(prepareUpgrade(dir));
  assert.ok((await readFile(file, 'utf8')) === raw);
  const other = await temporary(),
    broken = join(other, 'workbench-private.json');
  await writeFile(broken, 'broken');
  await assert.rejects(prepareUpgrade(other));
  assert.equal(await readFile(broken, 'utf8'), 'broken');
});
test('S06 备份只另存，禁止关联目录、别名、已有文件与过期请求', async () => {
  const dir = await temporary(),
    root = join(dir, 'source');
  await mkdir(root);
  const alias = join(dir, 'alias');
  await symlink(root, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const save = (target, guard = () => {}) =>
    writeNewFile(target, Buffer.from('new'), () => [root], guard);
  const file = join(root, 'keep.md');
  await writeFile(file, 'original');
  await link(file, join(dir, 'other.md'));
  for (const name of [join(alias, 'new.md'), join(root, 'new.md'), join(dir, 'other.md')])
    await assert.rejects(save(name));
  assert.equal(await readFile(file, 'utf8'), 'original');
  const out = join(dir, 'export.md');
  let i = 0;
  await assert.rejects(
    save(out, () => {
      if (++i === 2) throw Error('scope');
    }),
  );
  await save(out);
  await assert.rejects(save(out));
  assert.equal(await readFile(out, 'utf8'), 'new');
  assert.ok(!(await readdir(dir)).some((x) => x.startsWith('.save-')));
});

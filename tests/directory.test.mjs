import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { link, mkdir, mkdtemp, rm, symlink, writeFile, rename } from 'node:fs/promises';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
});
after(() => vite.close());
const { parseDocument, cells, compareFields, combineTables } =
  await vite.ssrLoadModule('/src/core/directory.ts');
const { compareImport, prepareChanges, detachChanges } = await vite.ssrLoadModule(
  '/electron/directoryDiff.ts',
);
const { scanDirectory, readSelected, checkRoot } = await vite.ssrLoadModule(
  '/electron/directoryFiles.ts',
);
const parse = (raw, maps = [{ kind: 'AUTO' }]) =>
  parseDocument({ fileId: 'f', docId: 'd', name: '测试资料.md', raw, maps });
const header = '|编号 / 时间|标题 / 主体|事件 / 材料|角度|\n|---|---|---|---|\n';
const row = (no, title = '路线' + no, angle = '初稿') =>
  '|' + no + ' / 夏季|**' + title + '**；甲、乙|观察；回访；图册|' + angle + '|\n';
const track = '|编号|标题|进度|\n|---|---|---|\n';
const ids = Array.from({ length: 100 }, (_, i) => String(i + 1).padStart(3, '0'));
test('I01/I05 双表、重复表头、复合列拆分、错列、Markdown 转义和内联代码', () => {
  const raw =
    '\uFEFF# 说明\n' +
    header +
    ids
      .slice(0, 50)
      .map((x) => row(x))
      .join('') +
    header +
    ids
      .slice(50)
      .map((x) => row(x))
      .join('') +
    '\n## 跟踪表\n' +
    track +
    ids.map((x) => '|' + x + '|路线' + x + '|待核|\n').join('');
  const parsed = parse(raw.replaceAll('\n', '\r\n'));
  const merged = combineTables(parsed.rows, parsed.issues);
  assert.deepEqual(parsed.issues, []);
  assert.equal(merged.length, 100);
  assert.deepEqual(
    merged.map((r) => r.key),
    ids,
  );
  assert.equal(merged[0].fields.year, '夏季');
  assert.equal(merged[0].fields.title, '路线001');
  assert.deepEqual(JSON.parse(merged[0].fields.people), ['甲', '乙']);
  assert.equal(merged[0].fields.event, '观察；回访');
  assert.equal(merged[0].fields.reference, '图册');
  assert.ok(merged.every((x) => x.fields.progress.includes('待核')));
  assert.deepEqual(
    cells('|a\\|b|' + String.fromCharCode(96) + 'a|b' + String.fromCharCode(96) + '||'),
    ['a|b', '\x60a|b\x60', ''],
  );
  const wrong = parse(header + row('01') + '|错位|行|\n\n' + track + '|01|同号其他|已发布|');
  assert.equal(combineTables(wrong.rows, wrong.issues).length, 0);
  assert.equal(wrong.issues.length, 3);
  const dup = parse(header + row('01') + row('01'));
  assert.equal(combineTables(dup.rows, dup.issues).length, 0);
  assert.equal(dup.issues.length, 2);
  assert.throws(() => parse('x', [{ kind: 'RULE', script: 'ignored' }]));
});
test('I01 无标题、元数据、混合附件、独立系列编号和仅本地分区', () => {
  const doc = parse('元数据\n连续第一行\n第二行\n## 附属材料\n附属一区\n## 补充\n附属二区', [
    {
      kind: 'WORK',
      number: '0001',
      series: '甲',
      metadata: true,
      attachmentHeading: '附属材料',
      mixed: true,
    },
  ]);
  assert.equal(doc.rows[0].fields.text, '连续第一行\n第二行');
  assert.equal(doc.rows[0].fields.mixed, '1');
  assert.equal(doc.rows[0].key, '0001');
  assert.match(doc.rows[0].fields.attachments, /附属二区/);
  for (const kind of ['OPERATIONS', 'CASE'])
    assert.equal(parse('合成内容', [{ kind }]).rows[0].restricted, true);
  assert.equal(parse('## L2 - 示例\n文本', [{ kind: 'REFERENCE' }]).rows[0].restricted, true);
});
const empty = () => ({ topicItems: [], draftAssets: [], projectMaterials: [], importBatches: [] });
const apply = (s, changes) => {
  for (const { table, row } of changes) {
    s[table] = s[table].filter((r) => r.id !== row.id);
    s[table].push(row);
  }
};
function preview(s, raw, mapping = [{ kind: 'AUTO' }], label = '说明.md') {
  const parsed = parse(raw, mapping);
  return compareImport(
    s,
    'set',
    [{ id: 'd', fileId: 'f', title: label, mapping, digest: raw }],
    parsed.rows,
    parsed.issues,
    [],
    true,
  );
}
const prepare = (p, options = {}) => prepareChanges('ws', p, { skip: [], resolutions: {}, ...options });
test('I02/I02b 幂等、三方比较、冲突、改名、范围缩小、缺失、断开和恢复', () => {
  const s = empty();
  const input = header + row('01') + row('02');
  const imported = prepare(preview(s, input));
  apply(s, imported.changes);
  assert.equal(s.topicItems.length, 2);
  assert.equal(prepare(preview(s, input)).changes.length, 0);
  const first = s.topicItems.find((x) => x.externalNo === '01');
  first.angle = '自己写的';
  assert.equal(prepare(preview(s, input)).changes.length, 0);
  const next = header + row('01', '路线01', '外来变化') + row('02');
  const changed = preview(s, next);
  const conflict = changed.entries.find((x) => x.view.status === 'CONFLICT').view;
  assert.ok(conflict.conflicts.includes('angle'));
  assert.throws(() => prepare(changed), /冲突/);
  apply(s, prepare(changed, { resolutions: { [conflict.id]: { angle: 'LOCAL' } } }).changes);
  assert.equal(s.topicItems.find((x) => x.id === first.id).angle, '自己写的');
  assert.equal(prepare(preview(s, next)).changes.length, 0);
  assert.deepEqual(
    compareFields({ a: '甲', b: '乙' }, { a: '丙', b: '乙' }, { a: '甲', b: '丁' }).merged,
    { a: '丙', b: '丁' },
  );
  assert.equal(prepare(preview(s, next, undefined, '改名.md')).counts.NEW, undefined);
  assert.ok(
    !preview(s, header + row('01'), [{ kind: 'AUTO', start: 1 }]).entries.some(
      (e) => e.view.status === 'MISSING',
    ),
  );
  assert.ok(
    !preview(s, header + row('01') + '|错列|').entries.some((e) => e.view.status === 'MISSING'),
  );
  const smaller = prepare(preview(s, header + row('01', '路线01', '外来变化')));
  assert.equal(smaller.counts.MISSING, 1);
  apply(s, smaller.changes);
  assert.equal(s.topicItems.length, 2);
  apply(s, detachChanges(s, 'set'));
  assert.ok(s.projectMaterials.every((x) => x.sourceState === 'DETACHED'));
  apply(s, prepare(preview(s, header + row('01', '路线01', '外来变化'))).changes);
  assert.equal(s.topicItems.length, 2);
  assert.equal(s.topicItems.find((x) => x.id === first.id).angle, '自己写的');
});
test('I02 正式来源更新生成候选，旧稿只读，确认留有版本和理由', () => {
  const s = empty(),
    maps = [{ kind: 'WORK', number: '0001' }];
  apply(s, prepare(preview(s, '本地原稿', maps)).changes);
  const p = preview(s, '外部更新', maps);
  assert.equal(p.entries[0].view.status, 'CANDIDATE');
  apply(s, prepare(p).changes);
  const latest = preview(s, '外部更新', maps);
  const id = latest.entries[0].view.id;
  apply(s, prepare(latest, { candidates: { [id]: { choice: 'SOURCE', reason: '已核对' } } }).changes);
  const m = s.projectMaterials.find((x) => x.kind === 'WORK');
  assert.equal(m.text, '外部更新');
  assert.equal(m.previous[0].fields.text, '本地原稿');
  assert.equal(s.draftAssets.length, 1);
  assert.equal(s.draftAssets[0].content, '本地原稿');
});
test('I03 本地只读扫描阻止越界、硬链接、目录嵌套、超限、非 UTF-8、替换和取消', async () => {
  await mkdir('.test-output', { recursive: true });
  const base = await mkdtemp(resolve('.test-output', 'dir-safe-'));
  const dir = join(base, 'source'),
    other = join(base, 'elsewhere');
  const signal = new AbortController().signal;
  try {
    await mkdir(dir);
    await mkdir(other);
    await writeFile(join(other, 'outside.md'), 'x');
    await symlink(other, join(dir, 'junction'), process.platform === 'win32' ? 'junction' : 'dir');
    await writeFile(join(dir, 'a.md'), '甲');
    await writeFile(join(dir, 'bad.txt'), Buffer.from([255, 255]));
    await writeFile(join(dir, '.settings.md'), 'y');
    await writeFile(join(dir, 'AGENTS.md'), 'z');
    await link(join(other, 'outside.md'), join(dir, 'hardlink.md'));
    await writeFile(join(dir, 'big.md'), Buffer.alloc(4 * 1024 * 1024 + 1));
    await assert.rejects(checkRoot(dir, [dir], []));
    await assert.rejects(checkRoot(dir, [], [base]));
    await assert.rejects(checkRoot(base, [], [dir]));
    await assert.rejects(checkRoot('\\\\remote\\path', [], []));
    const scan = await scanDirectory(dir, [], [], signal);
    assert.deepEqual(
      scan.files.map((x) => x.label),
      ['a.md', 'bad.txt'],
    );
    const [normal, bad] = scan.files;
    assert.equal((await readSelected(scan, normal, signal)).text, '甲');
    await assert.rejects(readSelected(scan, bad, signal), /UTF-8/);
    await assert.rejects(readSelected(scan, { ...normal, label: '../outside.md' }, signal));
    await assert.rejects(readSelected(scan, normal, AbortSignal.abort()));
    await rename(join(dir, 'a.md'), join(dir, 'moved.md'));
    await writeFile(join(dir, 'a.md'), '乙');
    await assert.rejects(readSelected(scan, normal, signal));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

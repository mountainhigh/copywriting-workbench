// Supply private markers as a JSON array on stdin. Never put markers in the
// repository, program arguments, fixtures, generated reports or the build.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import JSZip from 'jszip';

const markers = JSON.parse(
  readFileSync(0, 'utf8')
    .trim()
    .replace(/^\uFEFF/, ''),
);
if (
  !Array.isArray(markers) ||
  !markers.length ||
  markers.some((x) => typeof x !== 'string' || x.length < 3)
)
  throw Error('请通过标准输入指定本机私有标识');
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
const digest = (x) => createHash('sha256').update(x).digest('hex');
let count = 0;
const check = (data, section) => {
  const text = Buffer.isBuffer(data) ? data.toString('utf8') : data;
  const raw = text.normalize('NFC').toLowerCase();
  const decoded = raw.replace(/\\u([a-f0-9]{4})/g, (_, x) => String.fromCharCode(parseInt(x, 16)));
  for (const value of markers) {
    const needle = value.normalize('NFC').toLowerCase();
    if (
      raw.includes(needle) ||
      decoded.includes(needle) ||
      raw.includes(encodeURIComponent(value).toLowerCase())
    )
      throw Error('发现私有标识，禁止交付。范围 ' + section);
  }
  count++;
};
const tracked = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
  .toString()
  .split('\0')
  .filter(Boolean);
for (const name of tracked) {
  check(name, '仓库路径');
  if (statSync(name).isFile()) check(readFileSync(name), '仓库文件');
}
function walk(root) {
  for (const f of readdirSync(root, { recursive: true })) {
    const file = join(root, f);
    check(f, 'Web 路径');
    if (statSync(file).isFile()) check(readFileSync(file), 'Web 内容');
  }
}
if (process.env.CW_WEB_OUTPUT) walk(resolve(process.env.CW_WEB_OUTPUT));
for (const kind of process.argv.includes('--client-only') ? ['client'] : ['client', 'admin']) {
  const win = join('release', kind, 'win-unpacked', 'resources', 'app.asar');
  const base = kind === 'client' ? 'CopywritingWorkbench' : 'CopywritingWorkbenchAdmin';
  for (const platform of ['win', ...(process.argv.includes('--mac') ? ['arm64', 'x64'] : [])]) {
    const file =
      platform === 'win'
        ? join('release', kind, base + '-' + version + '-x64.zip')
        : join('release', 'macos', kind, base + '-' + version + '-macOS-' + platform + '.zip');
    const zip = await JSZip.loadAsync(readFileSync(file));
    const paths = Object.keys(zip.files);
    check(paths.join('\n'), '发布包路径');
    const items = zip.file(/\/?resources\/app\.asar$/i);
    if (items.length !== 1) throw Error('发布包结构异常');
    const data = await items[0].async('nodebuffer');
    if (platform === 'win' && digest(data) !== digest(readFileSync(win))) throw Error('归档校验失败');
    check(data, '发布包应用内容');
    for (const path of paths.filter((p) =>
      /\/resources\/(?!app\.asar$)|^resources\/(?!app\.asar$)/i.test(p),
    )) {
      if (
        /(?:\.sqlite|\.jsonl|\.db|\.pem|\.key|\.md|\.txt|\.docx)$/i.test(path) &&
        !/LICENSE/i.test(path)
      )
        throw Error('发现额外资料文件，请核查交付清单');
    }
    console.log(kind, platform, 'privacy OK');
  }
}
console.log('私有标识核查通过，检查项', count);

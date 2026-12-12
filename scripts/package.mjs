import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { build, Platform, Arch } from 'electron-builder';
import { buildDesktop } from './desktop-build.mjs';

const target = process.argv[2];
if (!['win', 'mac'].includes(target)) throw Error('请指定 win 或 mac。');
const mac = target === 'mac';
const macArch = process.env.CW_MAC_ARCH ?? 'both';
const cross = mac && process.platform === 'linux';
const macOutput = process.env.CW_MAC_TEST === '1' ? '.test-output/macos' : 'release/macos';
if (mac) {
  if (!['x64', 'arm64', 'both'].includes(macArch)) throw Error('CW_MAC_ARCH 必须为 arm64、x64 或 both。');
  if (process.platform === 'win32') throw Error('请在 Mac 打包，或在 Linux 生成待签名的 .app。');
  // ICNS ic08 wraps the existing 256px PNG without resampling.
  const png = readFileSync('assets/logo.png');
  if (png.readUInt32BE(16) !== 256 || png.readUInt32BE(20) !== 256) throw Error('图标需要 256×256 PNG');
  const header = Buffer.alloc(16);
  header.write('icns');
  header.writeUInt32BE(png.length + 16, 4);
  header.write('ic08', 8);
  header.writeUInt32BE(png.length + 8, 12);
  mkdirSync(macOutput, { recursive: true });
  writeFileSync(macOutput + '/icon.icns', Buffer.concat([header, png]));
}
const kinds = process.argv[3] ? [process.argv[3]] : ['client', 'admin'];
for (const kind of kinds) {
  if (!['client', 'admin'].includes(kind)) throw Error('请指定 client 或 admin。');
  const admin = kind === 'admin';
  const renderer = admin ? 'dist-admin' : 'dist';
  const main = admin ? 'dist-admin-electron' : 'dist-electron';
  const name = admin ? 'CopywritingWorkbenchAdmin' : 'CopywritingWorkbench';
  await buildDesktop(kind, process.env.CW_LICENSE_PUBLIC_KEY);
  const macArchitectures = macArch === 'both' ? [Arch.arm64, Arch.x64] : [Arch[macArch]];
  await build({
    publish: 'never',
    targets: mac
      ? Platform.MAC.createTarget(cross || process.env.CW_MAC_TEST === '1' ? ['dir'] : ['dmg', 'zip'], ...macArchitectures)
      : Platform.WINDOWS.createTarget(['portable', 'zip'], Arch.x64),
    config: {
      appId: 'cn.copywritingworkbench.' + kind,
      productName: name,
      artifactName: name + '-${version}-${arch}.${ext}',
      extraMetadata: { name: name.toLowerCase(), main: main + '/main.cjs' },
      directories: { output: (mac ? macOutput + '/' : 'release/') + kind, buildResources: 'assets' },
      files: [renderer + '/**/*', main + '/**/*', '!**/*.map', '!**/private.pem', '!**/issued.jsonl', '!**/*.log'],
      win: { icon: 'assets/icon.ico', signAndEditExecutable: false },
      ...(mac && process.env.CW_ELECTRON_DIST ? { electronDist: process.env.CW_ELECTRON_DIST } : {}),
      mac: {
        category: 'public.app-category.productivity',
        icon: macOutput + '/icon.icns',
        artifactName: name + '-${version}-macOS-${arch}.${ext}',
        ...(process.env.CW_MAC_TEST === '1' && process.env.CW_TEST_RCODESIGN
          ? { identity: null }
          : process.env.CW_MAC_ADHOC === '1' ? { identity: '-', hardenedRuntime: false } : {}),
      },
      portable: { artifactName: name + '-${version}-${arch}-portable.${ext}' }
    }
  });
}

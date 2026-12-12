import { build, Platform, Arch } from 'electron-builder';
import { buildDesktop } from './desktop-build.mjs';

const target = process.argv[2];
if (!['win', 'mac'].includes(target)) throw Error('请指定 win 或 mac。');
const kinds = process.argv[3] ? [process.argv[3]] : ['client', 'admin'];
for (const kind of kinds) {
  if (!['client', 'admin'].includes(kind)) throw Error('请指定 client 或 admin。');
  const admin = kind === 'admin';
  const renderer = admin ? 'dist-admin' : 'dist';
  const main = admin ? 'dist-admin-electron' : 'dist-electron';
  const name = admin ? 'CopywritingWorkbenchAdmin' : 'CopywritingWorkbench';
  await buildDesktop(kind, process.env.CW_LICENSE_PUBLIC_KEY);
  await build({
    targets: target === 'win'
      ? Platform.WINDOWS.createTarget(['portable', 'zip'], Arch.x64)
      : Platform.MAC.createTarget(['dmg', 'zip'], process.arch === 'arm64' ? Arch.arm64 : Arch.x64),
    config: {
      appId: 'cn.copywritingworkbench.' + kind,
      productName: name,
      artifactName: name + '-${version}-${arch}.${ext}',
      extraMetadata: { name: name.toLowerCase(), main: main + '/main.cjs' },
      directories: { output: 'release/' + kind, buildResources: 'assets' },
      files: [renderer + '/**/*', main + '/**/*', '!**/*.map', '!**/private.pem', '!**/issued.jsonl', '!**/*.log'],
      win: { icon: 'assets/icon.ico', signAndEditExecutable: false },
      mac: { category: 'public.app-category.productivity' },
      portable: { artifactName: name + '-${version}-${arch}-portable.${ext}' }
    }
  });
}

import { readFileSync } from 'node:fs';
import { verifyLicense } from '../../starter-core/license/verify.mjs';
import { initKeys, issueLicense } from './signing.mjs';

const usage = `管理员授权工具（Node.js 18+）
  node tools/license-admin/license-admin.mjs init <密钥目录>
  node tools/license-admin/license-admin.mjs issue <密钥目录> <32位设备码> <permanent|天数> [客户备注]
  node tools/license-admin/license-admin.mjs check <公钥文件> <设备码> <激活码>
密钥目录须在开发包之外，私钥与发码台账仅保留在管理员端。`;

try {
  const [command, directory, device, term, note] = process.argv.slice(2);
  if (command === 'init' && directory) {
    initKeys(directory);
    console.log('密钥已创建。仅将 public.pem 提供给客户端构建。');
  } else if (command === 'issue' && directory && device && term) {
    console.log(issueLicense(directory, device, term, note).code);
  } else if (command === 'check' && directory && device && term) {
    const result = verifyLicense(term, device, readFileSync(directory));
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } else {
    console.log(usage);
    if (command) process.exitCode = 1;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

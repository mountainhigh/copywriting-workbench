import { createHash } from 'node:crypto';

// Keep the V1.1 hash input stable across upgrades, architecture changes and Rosetta.
export function deviceFromOutput(platform: string, stdout: string, product: string) {
  let raw: string | undefined;
  if (platform === 'win32') raw = stdout.match(/MachineGuid\s+REG_SZ\s+([^\s]+)/i)?.[1];
  else if (platform === 'darwin') {
    raw = stdout.match(/"IOPlatformUUID"\s*=\s*"([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})"/i)?.[1];
    if (raw && /^(?:0{32}|f{32})$/i.test(raw.replaceAll('-', ''))) raw = undefined;
  }
  if (!raw) throw Error('系统未返回有效设备标识，无法生成设备码');
  return createHash('sha256').update(product + ':' + raw.trim().toLowerCase()).digest('hex').slice(0, 32);
}

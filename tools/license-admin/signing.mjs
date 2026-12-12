import { generateKeyPairSync, createPrivateKey, createPublicKey, sign, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync, appendFileSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PRODUCT } from '../../starter-core/license/verify.mjs';

const DAY = 86_400_000;

export function initKeys(directory) {
  const target = resolve(directory);
  mkdirSync(target, { recursive: true, mode: 0o700 });
  const privatePath = join(target, 'private.pem');
  const publicPath = join(target, 'public.pem');
  if (existsSync(privatePath) || existsSync(publicPath)) throw Error('密钥文件已存在，请选择空目录。');
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  writeFileSync(privatePath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
  try {
    writeFileSync(publicPath, publicKey.export({ type: 'spki', format: 'pem' }), { flag: 'wx' });
  } catch (error) {
    unlinkSync(privatePath);
    throw error;
  }
  return publicPath;
}

function readSigningKey(directory) {
  const publicPath = join(directory, 'public.pem');
  const privatePath = join(directory, 'private.pem');
  if (!existsSync(publicPath) || !existsSync(privatePath)) throw Error('目录缺少发码密钥，请选择完整密钥目录或创建新密钥。');
  const privateKey = createPrivateKey(readFileSync(privatePath));
  const publicKey = createPublicKey(readFileSync(publicPath));
  if (privateKey.asymmetricKeyType !== 'ed25519' || publicKey.asymmetricKeyType !== 'ed25519'
    || !createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).equals(publicKey.export({ type: 'spki', format: 'der' }))) {
    throw Error('密钥不匹配，请使用同一对 Ed25519 密钥。');
  }
  return privateKey;
}

export function inspectKeys(directory) {
  readSigningKey(directory);
  return join(directory, 'public.pem');
}

export function issueLicense(directory, device, term, note = '') {
  if (typeof device !== 'string' || !/^[a-f0-9]{32}$/i.test(device)) throw Error('设备码必须为 32 位十六进制字符。');
  if (term !== 'permanent' && (typeof term !== 'string' || !/^\d+$/.test(term) || Number(term) < 1 || Number(term) > 3650)) {
    throw Error('有效期须为永久或 1–3650 天。');
  }
  if (typeof note !== 'string' || note.length > 240) throw Error('客户备注最多 240 字。');
  const privateKey = readSigningKey(directory);
  const issuedAt = Date.now();
  const payload = {
    v: 1, product: PRODUCT, id: randomUUID(), device: device.toLowerCase(), issuedAt,
    expiresAt: term === 'permanent' ? null : issuedAt + Number(term) * DAY
  };
  const bytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const code = 'CW1.' + bytes.toString('base64url') + '.' + sign(null, bytes, privateKey).toString('base64url');
  const record = { ...payload, note: note.trim(), code };
  appendFileSync(join(directory, 'issued.jsonl'), JSON.stringify(record) + '\n', { mode: 0o600, flush: true });
  return record;
}

export function listIssued(directory) {
  const ledger = join(directory, 'issued.jsonl');
  if (!existsSync(ledger)) return [];
  try {
    return readFileSync(ledger, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)).reverse();
  } catch {
    throw Error('无法读取发码台账，请检查 issued.jsonl 或使用备份恢复。');
  }
}

export function recordsToCsv(records) {
  const escape = value => {
    let text = String(value ?? '');
    if (/^[\s]*[=+\-@\t\r\n]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  const headers = ['授权 ID', '设备码', '签发时间 (UTC)', '到期时间 (UTC)', '客户备注'];
  const rows = records.map(record => [
    record.id, record.device, new Date(record.issuedAt).toISOString(),
    record.expiresAt === null ? '永久' : new Date(record.expiresAt).toISOString(), record.note
  ]);
  return '\uFEFF' + [headers, ...rows].map(row => row.map(escape).join(',')).join('\r\n') + '\r\n';
}

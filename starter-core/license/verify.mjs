import {verify, createPublicKey} from 'node:crypto';
export const PRODUCT = 'copywriting-workbench';
export function verifyLicense(code, device, publicKey, now = Date.now()) {
  try {
    if (typeof code !== 'string' || code.length > 8192 || !/^[a-f0-9]{32}$/i.test(device)) return {ok:false,reason:'格式无效'};
    const parts = code.trim().split('.');
    if(parts.length!==3 || parts[0]!=='CW1' || !parts.slice(1).every(x=>/^[A-Za-z0-9_-]+$/.test(x))) return {ok:false,reason:'格式无效'};
    const raw=Buffer.from(parts[1],'base64url'), sig=Buffer.from(parts[2],'base64url');
    if(!verify(null,raw,createPublicKey(publicKey),sig)) return {ok:false,reason:'签名无效'};
    const p=JSON.parse(raw.toString('utf8'));
    if(p.v!==1 || p.product!==PRODUCT || typeof p.id!=='string' || !p.id || !Number.isSafeInteger(p.issuedAt) || p.issuedAt<0 || p.issuedAt>now+300000 || (p.expiresAt!==null && (!Number.isSafeInteger(p.expiresAt)||p.expiresAt<=p.issuedAt))) return {ok:false,reason:'授权内容无效'};
    if(p.device!==device.toLowerCase()) return {ok:false,reason:'设备不匹配'};
    if(p.expiresAt!==null && now>=p.expiresAt) return {ok:false,reason:'授权已到期'};
    return {ok:true,license:p};
  } catch {return {ok:false,reason:'授权无效'};}
}

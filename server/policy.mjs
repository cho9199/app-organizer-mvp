import {createHash,createHmac,randomBytes} from 'node:crypto';
export const hash = x => createHash('sha256').update(x).digest('hex');
export const deviceHash = (id,secret) => createHmac('sha256',secret).update(id).digest('hex');
export const nonce = () => randomBytes(32).toString('base64url');
export const referralCode = () => randomBytes(9).toString('base64url').toUpperCase();
export const DAY = 86400000;
export function milestone(count) { return Math.floor(count/3); }
export function validateVerdict(v, expected, packageName, now=Date.now()) {
 const d=v?.tokenPayloadExternal;
 if(!d || d.requestDetails?.requestPackageName!==packageName ||
    d.requestDetails?.nonce!==expected ||
    Math.abs(now-Number(d.requestDetails?.timestampMillis))>300000 ||
    !Number.isFinite(Number(d.requestDetails?.timestampMillis)) ||
    d.appIntegrity?.appRecognitionVerdict!=='PLAY_RECOGNIZED' ||
    !d.deviceIntegrity?.deviceRecognitionVerdict?.includes('MEETS_DEVICE_INTEGRITY') ||
    d.accountDetails?.appLicensingVerdict!=='LICENSED') return false;
 return true;
}

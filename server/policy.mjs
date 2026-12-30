import {createHash,createHmac,randomBytes} from 'node:crypto';
export const hash = x => createHash('sha256').update(x).digest('hex');
export const deviceHash = (id,secret) => createHmac('sha256',secret).update(id).digest('hex');
export const nonce = () => randomBytes(32).toString('base64url');
export const referralCode = () => randomBytes(9).toString('base64url').toUpperCase();
export const DAY = 86400000;
export function milestone(count) { return Math.floor(count/3); }
export function verdictFailure(v, expected, packageName, now=Date.now()) {
 const d=v?.tokenPayloadExternal;
 if(!d?.requestDetails) return 'REQUEST_DETAILS_MISSING';
 if(d.requestDetails.requestPackageName!==packageName) return 'PACKAGE_MISMATCH';
 if(d.requestDetails.nonce!==expected) return 'NONCE_MISMATCH';
 const time=Number(d.requestDetails?.timestampMillis);
 if(!Number.isFinite(time) || Math.abs(now-time)>300000) return 'REQUEST_EXPIRED';
 if(d.appIntegrity?.appRecognitionVerdict!=='PLAY_RECOGNIZED') return 'APP_NOT_RECOGNIZED';
 if(!d.deviceIntegrity?.deviceRecognitionVerdict?.includes('MEETS_DEVICE_INTEGRITY')) return 'DEVICE_NOT_RECOGNIZED';
 if(d.accountDetails?.appLicensingVerdict!=='LICENSED') return 'APP_NOT_LICENSED';
 return null;
}
export function validateVerdict(v, expected, packageName, now=Date.now()) {
 return verdictFailure(v,expected,packageName,now)===null;
}

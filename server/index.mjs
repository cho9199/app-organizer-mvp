import express from 'express';
import pg from 'pg';
import {GoogleAuth} from 'google-auth-library';
import {readFileSync,existsSync} from 'node:fs';
import {createVerify,createPublicKey} from 'node:crypto';
import {hash,deviceHash,nonce,referralCode,milestone,verdictFailure,sameNonce} from './policy.mjs';
const env=process.env;
for(const k of ['DATABASE_URL','SUPABASE_URL','SUPABASE_ANON_KEY','DEVICE_HASH_SECRET','ANDROID_PACKAGE']) if(!env[k]) throw Error('Missing '+k);
if(env.DEVICE_HASH_SECRET.length<32) throw Error('DEVICE_HASH_SECRET must be >=32 chars');
function databaseConfig(rawUrl){
 const url=new URL(rawUrl);
 const isSupabasePooler=url.hostname.endsWith('.pooler.supabase.com');
 const requestedMode=url.searchParams.get('sslmode');
 // pg-connection-string 2.x treats sslmode=require as verify-full on newer
 // Node runtimes. Remove URL SSL flags so the explicit TLS policy below wins.
 url.searchParams.delete('sslmode');
 url.searchParams.delete('uselibpqcompat');
 const config={connectionString:url.toString(),max:5,connectionTimeoutMillis:5000};
 if(isSupabasePooler || requestedMode==='no-verify') config.ssl={rejectUnauthorized:false};
 return config;
}
const rawPool=new pg.Pool(databaseConfig(env.DATABASE_URL));
const pool={
 async connect(){
  const client=await rawPool.connect();
  try { await client.query('SET search_path TO app_organizer, public'); return client; }
  catch(e){client.release(true);throw e;}
 },
 async query(sql,params){
  const client=await this.connect();
  try{return await client.query(sql,params);} finally{client.release();}
 }
};
const googleKeyFile='/etc/secrets/google-service-account.json';
const googleCredentials=env.GOOGLE_SERVICE_ACCOUNT_JSON ? JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON) : existsSync(googleKeyFile) ? JSON.parse(readFileSync(googleKeyFile,'utf8')) : undefined;
const google=new GoogleAuth({credentials:googleCredentials,scopes:['https://www.googleapis.com/auth/androidpublisher','https://www.googleapis.com/auth/playintegrity']});
const app=express();
app.disable('x-powered-by');
// Capacitor Android runs the web UI in a WebView origin. Allow the app to
// call this API and answer the browser's preflight request for Authorization.
app.use((req,res,next)=>{
 const origin=req.get('Origin');
 if(origin) {
  res.setHeader('Access-Control-Allow-Origin',origin);
  res.setHeader('Vary','Origin');
 }
 res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type, Idempotency-Key');
 res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
 if(req.method==='OPTIONS') return res.sendStatus(204);
 next();
});
app.use(express.json({limit:'24kb'}));
class Fault extends Error { constructor(code,status=400){super(code);this.status=status;} }
const fail=(code,status)=>{throw new Fault(code,status)};
async function tx(fn){
 const c=await pool.connect();
 try {await c.query('BEGIN');const r=await fn(c);await c.query('COMMIT');return r;}
 catch(e){await c.query('ROLLBACK');throw e;} finally{c.release();}
}
const one=async(c,s,p=[]) => (await c.query(s,p)).rows[0];
const auth=async(req,res,next)=>{
 try{
  const token=req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  if(!token) fail('UNAUTHENTICATED',401);
  const r=await fetch(env.SUPABASE_URL+'/auth/v1/user',{headers:{Authorization:'Bearer '+token,apikey:env.SUPABASE_ANON_KEY},signal:AbortSignal.timeout(5000)});
  if(!r.ok) fail('UNAUTHENTICATED',401);
  const u=await r.json(); if(!/^[0-9a-f-]{36}$/i.test(u.id)) fail('UNAUTHENTICATED',401);
  req.uid=u.id;
  const bucket=Math.floor(Date.now()/60000);
  const rate=await one(pool,'INSERT INTO api_rate_limits(key,bucket,count) VALUES($1,$2,1) ON CONFLICT(key,bucket) DO UPDATE SET count=api_rate_limits.count+1 RETURNING count',[u.id,bucket]);
  if(rate.count>60) fail('RATE_LIMIT',429);
  next();
 } catch(e){next(e)}
};
async function findDevice(c,uid){
 return await one(c,`SELECT d.*, (d.user_id=$1 OR COALESCE(a.iap_verified,false)) AS iap_allowed
 FROM devices d LEFT JOIN device_accounts a ON a.device_id=d.id AND a.user_id=$1
 WHERE d.user_id=$1 OR a.user_id=$1`,[uid]);
}
async function device(c,uid){return await findDevice(c,uid) || fail('DEVICE_REQUIRED',409);}
function post(path,fn){
 app.post(path,auth,async(req,res,next)=>{
  try{
   const key=req.get('Idempotency-Key');
   if(!key || !/^[a-zA-Z0-9_-]{16,100}$/.test(key)) fail('IDEMPOTENCY_KEY_REQUIRED');
   const bodyHash=hash(JSON.stringify(req.body ?? {}));
   // Google requests must finish before opening the database transaction.
   const cached=await one(pool,'SELECT * FROM api_idempotency WHERE user_id=$1 AND route=$2 AND key=$3',[req.uid,path,key]);
   if(cached){if(cached.body_hash!==bodyHash) fail('IDEMPOTENCY_CONFLICT',409);return res.json(cached.response);}
   const prepared=await fn.prepare?.(req);
   const result=await tx(async c=>{
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[req.uid+':'+path+':'+key]);
    const old=await one(c,'SELECT * FROM api_idempotency WHERE user_id=$1 AND route=$2 AND key=$3',[req.uid,path,key]);
    if(old){if(old.body_hash!==bodyHash) fail('IDEMPOTENCY_CONFLICT',409);return old.response;}
    const value=await fn(c,req,prepared);
    await c.query('INSERT INTO api_idempotency(user_id,route,key,body_hash,response) VALUES($1,$2,$3,$4,$5)',[req.uid,path,key,bodyHash,value]);
    return value;
   });
   res.json(result);
  }catch(e){next(e)}
 });
}
app.get('/health',(_,res)=>res.json({ok:true,deviceSessionRecovery:1}));
post('/v1/challenges',async(c,r)=>{
 const {action,appSetId}=r.body;
 if(!['register','claim','qualify','ad'].includes(action)) fail('INVALID_ACTION');
 if(typeof appSetId!=='string'||appSetId.length<8||appSetId.length>128) fail('INVALID_APPSET');
 const n=nonce();
 await c.query("INSERT INTO api_challenges(nonce,user_id,action,appset_hash,expires_at) VALUES($1,$2,$3,$4,now()+interval '10 minutes')",[n,r.uid,action,deviceHash(appSetId,env.DEVICE_HASH_SECRET)]);
 return {nonce:n,expiresIn:600};
});
async function consume(c,r,action){
 const {nonce:n,appSetId}=r.body;
 if(typeof n!=='string'||typeof appSetId!=='string') fail('INVALID_PROOF');
 const row=await one(c,'SELECT * FROM api_challenges WHERE nonce=$1 AND user_id=$2 AND action=$3 AND appset_hash=$4 AND consumed_at IS NULL AND expires_at>now() FOR UPDATE',[n,r.uid,action,deviceHash(appSetId,env.DEVICE_HASH_SECRET)]);
 if(!row) fail('CHALLENGE_INVALID',409);
 await c.query('UPDATE api_challenges SET consumed_at=now() WHERE nonce=$1',[n]);
 return row;
}
function proofHandler(action,fn){
 fn.prepare=async r=>{
  if(!r.body.integrityToken) fail('INTEGRITY_REQUIRED');
  const client=await google.getClient();
  const response=await client.request({url:'https://playintegrity.googleapis.com/v1/'+env.ANDROID_PACKAGE+':decodeIntegrityToken',method:'POST',data:{integrity_token:r.body.integrityToken},timeout:10000});
  const reason=verdictFailure(response.data,r.body.nonce,env.ANDROID_PACKAGE);
  if(reason){
   // Never log the token, nonce, account or raw Google response.
   const details=response.data?.tokenPayloadExternal?.requestDetails;
   console.warn('integrity rejected',reason,JSON.stringify({
    packageMatches:details?.requestPackageName===env.ANDROID_PACKAGE,
    noncePresent:typeof details?.nonce==='string',
    nonceMatches:sameNonce(details?.nonce,r.body.nonce),
    returnedNonceLength:typeof details?.nonce==='string'?details.nonce.length:null,
    expectedNonceLength:typeof r.body.nonce==='string'?r.body.nonce.length:null,
    requestHashPresent:typeof details?.requestHash==='string'
   }));
   fail('INTEGRITY_'+reason,403);
  }
 };
 post('/v1/referrals/'+action,asyncWrap(action,fn));
}
function asyncWrap(action,fn){
 const wrap=async(c,r,p)=>{await consume(c,r,action);return fn(c,r,p)};
 wrap.prepare=fn.prepare; return wrap;
}
proofHandler('register',async(c,r)=>{
 const h=deviceHash(r.body.appSetId,env.DEVICE_HASH_SECRET);
 await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[h]);
 await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['account:'+r.uid]);
 let d=await findDevice(c,r.uid);
 const onDevice=await one(c,'SELECT * FROM devices WHERE appset_hash=$1 FOR UPDATE',[h]);
 if(d && onDevice && d.id!==onDevice.id) fail('DEVICE_ALREADY_BOUND',409);
 if(d && d.appset_hash!==h){
  await c.query('UPDATE devices SET appset_hash=$1 WHERE id=$2',[h,d.id]);
  d={...d,appset_hash:h};
 }
 if(!d && onDevice){
  // Registration has already passed the action-bound Play Integrity check.
  // Preserve referral history for this installation. Paid access is restored
  // only after Google verifies a purchase token for this device.
  d=onDevice;
  await c.query('INSERT INTO device_accounts(user_id,device_id) VALUES($1,$2)',[r.uid,d.id]);
 }
 if(!d) d=await one(c,'INSERT INTO devices(user_id,appset_hash) VALUES($1,$2) RETURNING *',[r.uid,h]);
 let code=await one(c,'SELECT code FROM referral_codes WHERE device_id=$1',[d.id]);
 if(!code){code={code:referralCode()};await c.query('INSERT INTO referral_codes(code,device_id) VALUES($1,$2)',[code.code,d.id]);}
 return {deviceId:d.id,code:code.code};
});
proofHandler('claim',async(c,r)=>{
 const d=await device(c,r.uid);
 if(d.appset_hash!==deviceHash(r.body.appSetId,env.DEVICE_HASH_SECRET)) fail('DEVICE_MISMATCH',403);
 const inviter=await one(c,'SELECT device_id FROM referral_codes WHERE code=$1',[String(r.body.code??'').toUpperCase()]);
 if(!inviter) fail('CODE_NOT_FOUND',404);
 if(inviter.device_id===d.id) fail('SELF_REFERRAL',403);
 const old=await one(c,'SELECT * FROM referral_events WHERE invitee_id=$1',[d.id]);
 if(old){if(old.inviter_id!==inviter.device_id) fail('ALREADY_ATTRIBUTED',409);return {status:old.status};}
 await c.query("INSERT INTO referral_events(inviter_id,invitee_id,status) VALUES($1,$2,'pending')",[inviter.device_id,d.id]);
 return {status:'pending',qualifyAfterHours:24};
});
proofHandler('qualify',async(c,r)=>{
 const d=await device(c,r.uid);
 if(d.appset_hash!==deviceHash(r.body.appSetId,env.DEVICE_HASH_SECRET)) fail('DEVICE_MISMATCH',403);
 const event=await one(c,'SELECT *, created_at <= now()-interval \'24 hours\' AS aged FROM referral_events WHERE invitee_id=$1 FOR UPDATE',[d.id]);
 if(!event) fail('NO_ATTRIBUTION',404);
 if(event.status!=='pending') return {status:event.status};
 // Default gate requires 24h. A cleanup claim alone cannot prove a real OS action.
 if(!event.aged) fail('WAIT_24H',409);
 await c.query('SELECT id FROM devices WHERE id=$1 FOR UPDATE',[event.inviter_id]);
 const counts=await one(c,"SELECT count(*)::int AS total,count(*) FILTER (WHERE qualified_at >= date_trunc('day',now() AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul')::int AS daily FROM referral_events WHERE inviter_id=$1 AND status='qualified'",[event.inviter_id]);
 if(counts.total>=30 || counts.daily>=3){
  await c.query("UPDATE referral_events SET status='rejected',flag='INVITER_CAP' WHERE id=$1",[event.id]);
  return {status:'rejected',flag:'INVITER_CAP'};
 }
 await c.query("UPDATE referral_events SET status='qualified',qualified_at=now() WHERE id=$1",[event.id]);
 const m=milestone(counts.total+1);
 let issued=false;
 if((counts.total+1)%3===0){
  await c.query("INSERT INTO entitlement_passes(device_id,source,milestone,expires_at) VALUES($1,'referral',$2,now()+interval '14 days') ON CONFLICT DO NOTHING",[event.inviter_id,m]);
  issued=true;
 }
 return {status:'qualified',passIssued:issued};
});
app.get('/v1/entitlements/status',auth,async(r,res,next)=>{
 try{
  const d=await device(pool,r.uid);
  const p=await one(pool,"SELECT max(expires_at) FILTER (WHERE source='referral') AS expires_at, bool_or(source='iap') AS lifetime FROM entitlement_passes WHERE device_id=$1",[d.id]);
  const c=await one(pool,"SELECT count(*)::int AS qualified FROM referral_events WHERE inviter_id=$1 AND status='qualified'",[d.id]);
  const code=await one(pool,'SELECT code FROM referral_codes WHERE device_id=$1',[d.id]);
  res.json({serverTime:new Date().toISOString(),passExpiresAt:p.expires_at,lifetime:!!p.lifetime&&d.iap_allowed,qualified:c.qualified,code:code?.code,cacheTtlSeconds:300});
 }catch(e){next(e)}
});
post('/v1/ads/challenge',async(c,r)=>{
 const d=await device(c,r.uid),n=nonce();
 await c.query("INSERT INTO api_challenges(nonce,user_id,action,expires_at) VALUES($1,$2,'ad',now()+interval '20 minutes')",[n,r.uid]);
 return {customData:n};
});
app.get('/v1/ads/status',auth,async(r,res,next)=>{
 try{
 const row=await one(pool,'SELECT a.nonce FROM api_ad_rewards a JOIN api_challenges c USING(nonce) WHERE a.nonce=$1 AND c.user_id=$2 AND a.used_at IS NULL',[String(r.query.nonce??''),r.uid]);
 res.json({verified:!!row});
 }catch(e){next(e)}
});
let keyCache=null;
async function ssvKeys(){
 if(keyCache && Date.now()<keyCache.until) return keyCache.keys;
 const r=await fetch('https://www.gstatic.com/admob/reward/verifier-keys.json',{signal:AbortSignal.timeout(5000)});
 if(!r.ok) fail('KEYS_UNAVAILABLE',503);
 const keys=(await r.json()).keys;
 keyCache={keys,until:Date.now()+3600000};return keys;
}
// Verify the raw query prefix exactly as sent. signature and key_id must be last.
app.get('/v1/ads/ssv',async(r,res,next)=>{
 try{
 const raw=r.originalUrl.split('?')[1]??'';
 const match=raw.match(/^(.*)&signature=([^&]+)&key_id=(\d+)$/);
 if(!match) fail('INVALID_SIGNATURE',400);
 const key=(await ssvKeys()).find(k=>String(k.keyId)===match[3]);
 if(!key) fail('UNKNOWN_KEY',400);
 const verifier=createVerify('SHA256');verifier.update(match[1]);verifier.end();
 if(!verifier.verify(createPublicKey(key.pem),Buffer.from(decodeURIComponent(match[2]),'base64url'))) fail('INVALID_SIGNATURE',403);
 const params=new URLSearchParams(match[1]);
 if(!env.ADMOB_AD_UNIT || params.get('ad_unit')!==env.ADMOB_AD_UNIT || params.get('reward_item')!==(env.ADMOB_REWARD_ITEM||'batch')) fail('AD_UNIT_MISMATCH',403);
 const n=params.get('custom_data'), tid=params.get('transaction_id');
 if(!n||!tid) fail('INVALID_REWARD');
 await tx(async c=>{
  const ch=await one(c,"SELECT nonce FROM api_challenges WHERE nonce=$1 AND action='ad' AND expires_at>now() FOR UPDATE",[n]);
  if(!ch) fail('CHALLENGE_EXPIRED',409);
  await c.query('INSERT INTO api_ad_rewards(nonce,transaction_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[n,tid]);
 });
 res.sendStatus(200);
 }catch(e){next(e)}
});
post('/v1/batch/authorize',async(c,r)=>{
 const d=await device(c,r.uid);
 const pass=await one(c,"SELECT 1 FROM entitlement_passes WHERE device_id=$1 AND ((source='iap' AND $2) OR (source='referral' AND expires_at>now())) LIMIT 1",[d.id,d.iap_allowed]);
 if(pass) return {authorized:true,source:'pass'};
 const reward=await one(c,'UPDATE api_ad_rewards a SET used_at=now() FROM api_challenges c WHERE a.nonce=c.nonce AND a.nonce=$1 AND c.user_id=$2 AND a.used_at IS NULL AND a.verified_at>now()-interval \'20 minutes\' RETURNING a.nonce',[r.body.nonce??'',r.uid]);
 if(!reward) fail('REWARD_REQUIRED',403);
 return {authorized:true,source:'ad'};
});
const verifyPurchase=async(c,r,p)=>{
 const d=await device(c,r.uid);
 const th=hash(r.body.purchaseToken);
 const old=await one(c,'SELECT device_id FROM api_purchases WHERE token_hash=$1',[th]);
 if(old && old.device_id!==d.id) fail('PURCHASE_BOUND',409);
 await c.query('INSERT INTO api_purchases(token_hash,device_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[th,d.id]);
 await c.query("INSERT INTO entitlement_passes(device_id,source,milestone) VALUES($1,'iap',0) ON CONFLICT DO NOTHING",[d.id]);
 await c.query('UPDATE device_accounts SET iap_verified=true WHERE user_id=$1 AND device_id=$2',[r.uid,d.id]);
 return {lifetime:true};
};
verifyPurchase.prepare=async r=>{
 const token=r.body.purchaseToken;
 if(typeof token!=='string'||token.length<10||token.length>4096) fail('INVALID_PURCHASE');
 const client=await google.getClient();
 const base='https://androidpublisher.googleapis.com/androidpublisher/v3/applications/'+env.ANDROID_PACKAGE+'/purchases/products/remove_ads_lifetime/tokens/'+encodeURIComponent(token);
 const {data}=await client.request({url:base,timeout:10000});
 const d=await device(pool,r.uid);
 const accounts=await pool.query('SELECT user_id FROM device_accounts WHERE device_id=$1',[d.id]);
 const allowed=[r.uid,d.user_id,...accounts.rows.map(a=>a.user_id)];
 if(data.purchaseState!==0 || !allowed.some(id=>hash(id)===data.obfuscatedExternalAccountId)) fail('PURCHASE_INVALID',403);
 if(data.acknowledgementState!==1) await client.request({url:base+':acknowledge',method:'POST',data:{},timeout:10000});
};
post('/v1/iap/verify',verifyPurchase);
app.use((e,req,res,_next)=>{
 const status=e instanceof Fault?e.status:503;
 if(!(e instanceof Fault)) console.error('request failed',e.message);
 res.status(status).json({error:e instanceof Fault?e.message:'SERVICE_UNAVAILABLE'});
});
app.listen(env.PORT||8080);

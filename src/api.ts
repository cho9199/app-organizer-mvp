import {money,store} from './bridge';
/// <reference types="vite/client" />
const url=import.meta.env.VITE_API_URL as string|undefined;
const supa=import.meta.env.VITE_SUPABASE_URL as string|undefined;
const key=import.meta.env.VITE_SUPABASE_ANON_KEY as string|undefined;
type Session={access_token:string;refresh_token:string;expires_at:number;user:{id:string}};
let session:Session|undefined;
let loginPromise:Promise<Session>|undefined;
export const configured=!!(url&&supa&&key);
async function login():Promise<Session>{
 if(!configured) throw Error('서버 설정이 필요합니다');
 if(!session){const v=await store.read(); if(v.value) session=JSON.parse(v.value);}
 if(session && session.expires_at>Date.now()/1000+60) return session;
 const oldSession=session;
 const endpoint=oldSession?'/auth/v1/token?grant_type=refresh_token':'/auth/v1/signup';
 let r:Response;
 try {
  r=await fetch(supa+endpoint,{method:'POST',headers:{apikey:key!,'Content-Type':'application/json'},body:JSON.stringify(oldSession?{refresh_token:oldSession.refresh_token}:{})});
 } catch { throw Error('인증 서버에 연결할 수 없습니다. 인터넷 연결을 확인하세요'); }
 // A stale refresh token can remain after reinstall/update. Clear it once and
 // create a fresh anonymous session instead of trapping the app on startup.
 if(!r.ok && oldSession){
  session=undefined;
  await store.write({value:''});
  return login();
 }
 if(!r.ok) throw Error('로그인 갱신 실패. 네트워크와 계정 설정을 확인하세요');
 session=await r.json() as Session;
 if(!session.access_token || !session.user?.id) throw Error('익명 인증 설정을 확인하세요');
 await store.write({value:JSON.stringify(session)});
 return session;
}
export async function getSession(){if(!loginPromise) loginPromise=login().finally(()=>{loginPromise=undefined});return loginPromise;}
export async function api<T>(path:string,body?:object,idem=crypto.randomUUID()):Promise<T>{
 const s=await getSession();
 let r:Response;
 try {
  r=await fetch(url+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+s.access_token,...(body?{'Content-Type':'application/json','Idempotency-Key':idem}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(15000)});
 } catch { throw Error('서버에 연결할 수 없습니다. 인터넷 연결을 확인하세요'); }
 const data=await r.json();
 if(!r.ok) throw Error(data.error||'서버 요청 실패');
 return data as T;
}
export type Status={serverTime:string;passExpiresAt:string|null;lifetime:boolean;qualified:number;code:string;cacheTtlSeconds:number};
export async function proof(action:string){
 const {appSetId}=await money.identity();
 const {nonce}=await api<{nonce:string}>('/v1/challenges',{action,appSetId});
 const {token}=await money.integrity({nonce});
 return {appSetId,nonce,integrityToken:token};
}
export async function accountHash(){
 const {user}=await getSession();
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(user.id));
 return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
}

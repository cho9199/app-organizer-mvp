import {registerPlugin, type PluginListenerHandle} from '@capacitor/core';
export interface AppRow {packageName:string; label:string; bytes:number; sizeKind:'apk'|'storage'; installedAt:number; lastUsedAt:number|null; category:string; protected:boolean; system:boolean}
export interface Queue {id?:string;deletedPackages?:string[];state:'idle'|'ready'|'waiting'|'paused'|'done'; index?:number; deleted?:number; cancelled?:number; streak?:number; items?:string[]; mode?:string}
interface AppManager {
 list():Promise<{apps:AppRow[];usageAllowed:boolean}>;
 usageSettings():Promise<void>; setLock(v:{packageName:string;locked:boolean}):Promise<void>;
 deleteOne(v:{packageName:string}):Promise<void>;
 startBatch(v:{packages:string[];authorized:boolean}):Promise<void>;
 queueStatus():Promise<Queue>; resumeQueue():Promise<void>; stopQueue():Promise<void>;
 addListener(event:'queueChanged',cb:(q:Queue)=>void):Promise<PluginListenerHandle>;
}
interface Monetization {
 installReferrer():Promise<{available?:boolean;code?:string}>;
 consent():Promise<{canRequestAds:boolean;privacyRequired:boolean}>;
 privacy():Promise<{canRequestAds:boolean;privacyRequired:boolean}>;
 identity():Promise<{appSetId:string;scope:number}>;
 integrity(v:{nonce:string}):Promise<{token:string}>;
 reward(v:{internal:boolean;customData?:string}):Promise<{earned:boolean}>;
 product():Promise<{price:string}>;
 buy(v:{accountHash:string;price:string}):Promise<{purchaseToken:string}>;
 restore():Promise<{tokens:string[]}>;
}
interface PrivateStore {read():Promise<{value?:string}>;write(v:{value:string}):Promise<void>;share(v:{png:string}):Promise<void>;shareText(v:{text:string}):Promise<void>}
export const manager=registerPlugin<AppManager>('AppManager');
export const money=registerPlugin<Monetization>('Monetization');
export const store=registerPlugin<PrivateStore>('PrivateStore');

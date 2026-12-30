import test from 'node:test';
import assert from 'node:assert/strict';
import {hash,deviceHash,nonce,referralCode,milestone,validateVerdict,verdictFailure,sameNonce} from '../server/policy.mjs';
const now=1700000000000;
test('nonce accepts equivalent padding only and rejects altered bytes',()=>{
 const n=nonce();
 assert.equal(sameNonce(n,n),true);
 assert.equal(sameNonce(n+'=',n),true);
 assert.equal(sameNonce(nonce(),n),false);
 assert.equal(sameNonce(n+'==',n),false);
});
const valid=()=>({tokenPayloadExternal:{requestDetails:{requestPackageName:'com.cho.apporganizer',nonce:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',timestampMillis:String(now)},appIntegrity:{appRecognitionVerdict:'PLAY_RECOGNIZED'},deviceIntegrity:{deviceRecognitionVerdict:['MEETS_DEVICE_INTEGRITY']},accountDetails:{appLicensingVerdict:'LICENSED'}}});
test('integrity failures identify the rejected condition without accepting it',()=>{
 const check=v=>verdictFailure(v,'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA','com.cho.apporganizer',now);
 const v=valid();v.tokenPayloadExternal.deviceIntegrity={};
 assert.equal(check(v),'DEVICE_NOT_RECOGNIZED');
 const a=valid();a.tokenPayloadExternal.appIntegrity={};assert.equal(check(a),'APP_NOT_RECOGNIZED');
 const l=valid();l.tokenPayloadExternal.accountDetails={};assert.equal(check(l),'APP_NOT_LICENSED');
 assert.equal(check({}),'REQUEST_DETAILS_MISSING');
 const p=valid();p.tokenPayloadExternal.requestDetails.requestPackageName='other';
 assert.equal(check(p),'PACKAGE_MISMATCH');
 const n=valid();n.tokenPayloadExternal.requestDetails.nonce='other';
 assert.equal(check(n),'NONCE_MISMATCH');assert.equal(check(valid()),null);
});
test('integrity binds package, nonce, time and licensing',()=>{
 assert.equal(validateVerdict(valid(),'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA','com.cho.apporganizer',now),true);
 assert.equal(validateVerdict(valid(),'other','com.cho.apporganizer',now),false);
 assert.equal(validateVerdict(valid(),'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA','wrong',now),false);
 assert.equal(validateVerdict(valid(),'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA','com.cho.apporganizer',now+300001),false);
 const v=valid();v.tokenPayloadExternal.accountDetails.appLicensingVerdict='UNLICENSED';
 assert.equal(validateVerdict(v,'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA','com.cho.apporganizer',now),false);
});
test('missing or invalid timestamp fails closed',()=>{
 const v=valid();v.tokenPayloadExternal.requestDetails.timestampMillis='NaN';
 assert.equal(validateVerdict(v,'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA','com.cho.apporganizer',now),false);
 assert.equal(validateVerdict({},'abc','x',now),false);
});
test('device hash is keyed and stable',()=>{
 assert.equal(deviceHash('id','secret'),deviceHash('id','secret'));
 assert.notEqual(deviceHash('id','secret'),deviceHash('id','other'));
 assert.equal(hash('abc').length,64);
});
test('milestones every three qualified referrals',()=>{
 assert.deepEqual([0,1,2,3,4,5,6,30].map(milestone),[0,0,0,1,1,1,2,10]);
});
test('tokens have sufficient random length',()=>{
 assert.match(nonce(),/^[A-Za-z0-9_-]{43}$/);
 assert.notEqual(nonce(),nonce());
 assert.match(referralCode(),/^[A-Z0-9_-]{12}$/);
});

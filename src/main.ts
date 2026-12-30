import {manager,money,store,type AppRow,type Queue} from './bridge';
import {api,proof,configured,accountHash,type Status} from './api';
import {monetizationError,needsReward,requireReward} from './monetization';
import './style.css';
const root=document.querySelector<HTMLElement>('#app')!;
let apps:AppRow[]=[], usage=false, queue:Queue={state:'idle'}, status:Status|undefined, loading=true;
let statusAt=0, busy=false, sort='size', category='전체', filter='all', search='', selected=new Set<string>(), message='';
let lastDone='';
let progressText='', toastTimer:ReturnType<typeof setTimeout>|undefined, lastToast='';
const playUrl='https://play.google.com/store/apps/details?id=com.cho.apporganizer';
const testAds=import.meta.env.MODE==='internal';
const errorText:Record<string,string>={
 SELF_REFERRAL:'내가 만든 초대 코드는 내 기기에서 사용할 수 없습니다. 친구의 기기에서 입력해 주세요.',
 CODE_NOT_FOUND:'초대 코드를 찾을 수 없습니다. 코드를 다시 확인해 주세요.',
 ALREADY_ATTRIBUTED:'이미 다른 초대 코드가 등록되어 있습니다.',
 WAIT_24H:'초대 등록 후 24시간이 지나면 인정 여부를 확인할 수 있습니다.',
 DEVICE_REQUIRED:'기기 등록을 완료하지 못했습니다. 다시 시도해 주세요.',
 INTEGRITY_UNAVAILABLE:'Google Play 기기 확인에 실패했습니다. Play 스토어에서 설치한 앱인지 확인해 주세요.',
 INTEGRITY_REJECTED:'Google Play 기기 확인이 거절되었습니다. Play 스토어에서 앱을 업데이트해 주세요.',
 INTEGRITY_REQUEST_MISMATCH:'기기 확인 요청이 만료되었거나 일치하지 않습니다. 다시 시도해 주세요.'
};
function friendly(e:unknown){const raw=e instanceof Error?e.message:String(e);return monetizationError(raw)||Object.entries(errorText).find(([key])=>raw.toUpperCase().includes(key))?.[1]||(/^[A-Z][A-Z_ -]+$/.test(raw)?'요청을 완료하지 못했습니다. 잠시 후 다시 시도해 주세요.':raw);}
function progress(text:string){progressText=text;render();}
let price='', productNote='Google Play에서 가격 확인 중…', checkingPrice=false;
let adNote='', privacyRequired=false, consentReady=false, consentTask:Promise<void>|undefined;
async function checkPrice(){
 if(checkingPrice)return;
 checkingPrice=true;
 price='';productNote='Google Play에서 가격 확인 중…';render();
 try{
  const product=await money.product();
  if(!product.price)throw Error('PRODUCT_UNAVAILABLE');
  price=product.price;productNote='한 번 결제하면 광고 없이 여러 앱을 정리할 수 있어요.';
 }catch(e){productNote=friendly(e);}
 finally{checkingPrice=false;render();}
}
async function updateConsent(settings=false){
 if(consentTask)return consentTask;
 consentTask=(async()=>{
  try{
   const state=settings?await money.privacy():await money.consent();
   privacyRequired=state.privacyRequired;
   consentReady=state.canRequestAds;
   if(!consentReady)throw Error('CONSENT_REQUIRED');
   adNote='';
  }catch(e){consentReady=false;adNote=friendly(e);throw e;}
  finally{render();}
 })().finally(()=>{consentTask=undefined;});
 return consentTask;
}
async function watchReward(customData?:string){
 adNote='';
 try{
  progress('광고 개인정보 설정을 확인하고 있습니다…');
  if(!consentReady||consentTask)await updateConsent();
  progress(testAds?'Google 테스트 광고를 불러오고 있습니다…':'보상 광고를 불러오고 있습니다…');
  const result=await money.reward({internal:testAds,customData});
  adNote=result.earned?'광고 시청 완료':'시청을 완료하기 전에 광고를 닫았어요.';
  return result;
 }catch(e){adNote=friendly(e);throw e;}
}
function acceptReward(){
 if(!window.confirm('보상 광고를 끝까지 보면 선택한 앱을 한 번에 정리할 수 있어요. 각 앱의 삭제 여부는 직접 확인합니다. 한 개씩 정리하면 광고가 없어요.\n\n광고를 볼까요?'))throw Error('정리를 취소했습니다.');
}
type History={count:number;categories:string[];bytes:number;date:string};
let history:History[]=JSON.parse(localStorage.getItem('history')||'[]');
let pendingRows:AppRow[]=JSON.parse(localStorage.getItem('pendingRows')||'[]');
const esc=(s:unknown)=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const mb=(n:number)=>(n/1048576).toFixed(1)+' MB';
const date=(n:number|null)=>n?new Date(n).toLocaleDateString('ko-KR'):'확인 불가';
const unused=(a:AppRow)=>usage && (a.lastUsedAt?Date.now()-a.lastUsedAt>30*86400000:Date.now()-a.installedAt>30*86400000);
function rows(){
 return apps.filter(a=>(!a.system || filter==='protected') && (filter==='all' || filter==='unused'&&unused(a) || filter==='protected'&&a.protected) && (category==='전체'||a.category===category) && a.label.toLowerCase().includes(search.toLowerCase()))
 .sort((a,b)=>sort==='size'?b.bytes-a.bytes:sort==='used'?(a.lastUsedAt??0)-(b.lastUsedAt??0):sort==='installed'?b.installedAt-a.installedAt:a.label.localeCompare(b.label,'ko'));
}
function render(){
 if(message!==lastToast){
  if(toastTimer)clearTimeout(toastTimer);
  lastToast=message;
  if(message)toastTimer=setTimeout(()=>{message='';lastToast='';render();},4500);
 }
 const valid=status && Date.now()-statusAt<300000;
 const pass=valid&&status!.passExpiresAt?Math.max(0,Math.ceil((Date.parse(status!.passExpiresAt)-(Date.parse(status!.serverTime)+Date.now()-statusAt))/86400000)):0;
 const cats=['전체',...new Set(apps.map(a=>a.category))];
 root.innerHTML=`<header><small>ANDROID · 앱 관리</small><h1>앱 정리 도우미</h1><p>앱 용량과 사용 기록을 확인하고 직접 정리하세요.</p>${testAds?'<small>내부 테스트 · 테스트 광고 사용 중</small>':''}</header>
 ${loading?'<section class="panel loading-panel"><b>앱 목록을 불러오는 중입니다</b><div class="progress"><span></span></div><p>설치된 앱을 확인하고 있습니다. 잠시만 기다려 주세요.</p></section>':''}
 <section class="panel invite-panel"><strong>${valid&&status!.lifetime?'광고 제거 평생권':pass?'초대 패스 D-'+pass:'친구 초대 혜택'}</strong>
 <p>${valid?'초대 인정 '+status!.qualified+'명 · 코드 '+esc(status!.code):'친구를 초대하면 일정 기간 여러 앱을 한 번에 정리할 수 있어요.'}</p>
 ${localStorage.getItem('pendingInviteCode')?'<p class="invite-notice">초대 코드가 도착했습니다. ‘받은 코드 입력’을 눌러 등록해 주세요.</p>':''}
 <div class="guide"><b>이용 방법</b><span>① 초대 코드 만들기</span><span>② 카톡·문자로 보내기</span><span>③ 친구가 설치 후 코드 입력</span><span>④ 초대 인정 배지와 혜택 확인</span></div>
 <div class="actions"><button class="primary" data-act="invite">초대 코드 만들고 공유</button><button data-act="claim">받은 코드 입력</button><button data-act="qualify">초대 인정 확인</button></div></section>
 <section class="panel"><strong>광고 제거</strong>
 <p aria-live="polite">${valid&&status!.lifetime?'광고 영구 제거를 사용하고 있어요.':esc(productNote)}</p>
 <div class="actions">
 ${valid&&status!.lifetime?'':price?`<button class="purchase" data-act="buy">광고 영구 제거 · ${esc(price)}</button>`:`<button data-act="product" ${checkingPrice?'disabled':''}>${checkingPrice?'가격 확인 중…':'상품 다시 확인'}</button>`}
 <button data-act="restore">구매 복원</button>
 ${privacyRequired?'<button data-act="privacy">광고 개인정보 설정</button>':''}</div>
 ${testAds?`<div class="demo"><button data-act="demo">테스트 광고 보기</button><p>앱 삭제 없이 광고만 확인합니다.</p></div>`:''}
 ${adNote?`<p class="ad-note" role="status">${esc(adNote)}</p>`:''}
 <a class="policy-link" href="https://cho9199.github.io/privacy-app-organizer.html" target="_blank" rel="noopener noreferrer">개인정보처리방침</a></section>
 <section class="panel"><strong>사용 기록 권한</strong><p>${usage?'설정 완료 · 30일 이상 사용하지 않은 앱을 미사용 후보로 표시합니다.':'권한을 허용하면 오래 사용하지 않은 앱을 쉽게 찾을 수 있습니다. 허용하지 않아도 앱 정리는 가능합니다.'}</p><div class="actions"><button data-act="usage">${usage?'권한 다시 설정':'사용 기록 권한 설정'}</button><button data-act="refresh">앱 목록 새로고침</button></div></section>
 <section class="panel"><div class="controls">
 <input id="search" placeholder="앱 검색" value="${esc(search)}"/>
 <select id="sort">${[['size','용량순'],['used','오래된 사용순'],['installed','최근 설치순'],['name','이름순']].map(([v,l])=>`<option value="${v}" ${sort===v?'selected':''}>${l}</option>`).join('')}</select>
 <select id="filter">${[['all','전체 앱'],['unused','미사용 후보'],['protected','보호 앱']].map(([v,l])=>`<option value="${v}" ${filter===v?'selected':''}>${l}</option>`).join('')}</select>
 <select id="category">${cats.map(c=>`<option ${category===c?'selected':''}>${esc(c)}</option>`).join('')}</select></div>
 <div id="list">${loading?'':rows().map(a=>`<article><input type="checkbox" data-select="${esc(a.packageName)}" ${a.protected?'disabled':''} ${selected.has(a.packageName)?'checked':''}/>
 <div class="appinfo"><b>${esc(a.label)}</b><small>${esc(a.category)} · ${mb(a.bytes)}${a.sizeKind==='apk'?' (APK)':''} · 사용 ${date(a.lastUsedAt)} · 설치 ${date(a.installedAt)}</small></div>
 <button data-lock="${esc(a.packageName)}" ${a.system?'disabled':''}>${a.protected?'잠금 해제 요청':'보호'}</button>
 <button data-delete="${esc(a.packageName)}" ${a.protected?'disabled':''}>삭제</button></article>`).join('')||'<p>표시할 앱이 없습니다.</p>'}</div>
 <div class="cleanup-action"><button class="primary" data-act="batch" aria-label="선택 앱 정리">정리<br><small>${selected.size}개 선택</small></button></div></section>
 ${queue.state!=='idle'&&queue.state!=='done'?`<section class="panel"><b>삭제 진행 ${queue.index??0}/${queue.items?.length??0} · ${esc(queue.state)}</b><p>연속 취소 3회 또는 중단 시 재개할 수 있습니다.</p><button data-act="resume">재개</button><button data-act="stop">중단</button></section>`:''}
 <section class="panel"><h2>정리 기록</h2>${history.slice(0,10).map(h=>`<p>${esc(h.date)} · ${h.count}개 · ${mb(h.bytes)}</p>`).join('')||'<p>아직 기록이 없습니다.</p>'}${history.length?'<button data-act="share">최근 결과 공유</button>':''}</section>
 ${busy?`<div class="operation-status" role="status" aria-live="polite"><span class="spinner"></span>${esc(progressText||'처리 중입니다…')}</div>`:''}
 <aside role="status" aria-live="polite">${esc(message)}</aside>`;
 if(busy)root.querySelectorAll<HTMLInputElement>('button,input,select').forEach(b=>{b.disabled=true;});
}
async function refresh(){loading=true;render();try{const r=await manager.list();apps=r.apps;usage=r.usageAllowed;selected=new Set([...selected].filter(p=>apps.some(a=>a.packageName===p&&!a.protected)));}finally{loading=false;render();}}
async function syncStatus(){if(!configured)return;try{status=await api<Status>('/v1/entitlements/status');statusAt=Date.now();}catch{status=undefined;}render();}
async function register(force=false){
 if(!force && status?.code && Date.now()-statusAt<300000) return {code:status.code};
 if(!configured){
  const saved=localStorage.getItem('localInviteCode');
  const code=saved||('LOCAL-'+crypto.randomUUID().slice(0,6).toUpperCase());
  localStorage.setItem('localInviteCode',code);return {code};
 }
 const p=await proof('register');
 const r=await api<{code:string}>('/v1/referrals/register',p);
 await syncStatus();return r;
}
function showError(e:unknown){console.warn('Operation failed',e);message=friendly(e);render();}
async function authorize(){
 progress('정리 권한을 확인하고 있습니다…');
 if(!configured) throw Error('일괄 정리에 서버 설정이 필요합니다');
 if(!await needsReward(()=>api<{authorized:boolean}>('/v1/batch/authorize',{}),()=>register(true)))return;
 if(testAds){
  acceptReward();
  await requireReward(()=>watchReward());
  progress('앱 삭제를 준비하고 있습니다…');return;
 }
 const saved=JSON.parse(localStorage.getItem('pendingReward')||'null') as {nonce:string;at:number}|null;
 let customData=saved && Date.now()-saved.at<1200000?saved.nonce:'';
 if(customData){
  try {await api('/v1/batch/authorize',{nonce:customData});localStorage.removeItem('pendingReward');return;}
  catch(e){if(!(e instanceof Error)||e.message!=='REWARD_REQUIRED')throw e;}
  throw Error('이전 광고의 서버 검증 대기 중입니다. 잠시 후 재시도하세요. 20분 후 새 광고를 요청할 수 있습니다.');
 }
 acceptReward();
 customData=(await api<{customData:string}>('/v1/ads/challenge',{})).customData;
 await requireReward(()=>watchReward(customData));
 progress('광고 보상을 확인하고 있습니다…');
 localStorage.setItem('pendingReward',JSON.stringify({nonce:customData,at:Date.now()}));
 for(let i=0;i<15;i++){
  try{await api('/v1/batch/authorize',{nonce:customData});localStorage.removeItem('pendingReward');return;}catch(e){if(!(e instanceof Error)||e.message!=='REWARD_REQUIRED')throw e;}
  await new Promise(r=>setTimeout(r,2000));
 }
 throw Error('서버 광고 검증 대기 중입니다. 잠시 후 다시 시도하세요');
}
async function onQueue(q:Queue){
 queue=q;
 if(q.state==='done'){
  const sig=q.id||JSON.stringify(q);
  if(sig!==lastDone && q.deleted && pendingRows.length){
   lastDone=sig;
   // Only packages no longer installed count toward the summary.
   const deleted=pendingRows.filter(a=>q.deletedPackages?.includes(a.packageName));
   if(deleted.length){
    message=deleted.length===1?'삭제되었습니다':`${deleted.length}개 앱이 삭제되었습니다`;
    history.unshift({count:deleted.length,categories:[...new Set(deleted.map(a=>a.category))],bytes:deleted.reduce((s,a)=>s+a.bytes,0),date:new Date().toLocaleDateString('ko-KR')});
    history=history.slice(0,50);localStorage.setItem('history',JSON.stringify(history));
   }
  }
  pendingRows=[];localStorage.removeItem('pendingRows');selected.clear();await refresh();
 }
 render();
}
async function share(){
 const h=history[0];if(!h)return;
 const c=document.createElement('canvas');c.width=1080;c.height=760;const ctx=c.getContext('2d')!;
 ctx.fillStyle='#12243b';ctx.fillRect(0,0,1080,760);ctx.fillStyle='#75dfc1';ctx.font='bold 48px sans-serif';ctx.fillText('앱 정리 완료',70,110);
 ctx.fillStyle='white';ctx.font='bold 78px sans-serif';ctx.fillText(h.count+'개 앱 정리',70,280);
 ctx.font='48px sans-serif';ctx.fillText('추정 확보 '+mb(h.bytes),70,390);
 ctx.font='32px sans-serif';ctx.fillText(h.categories.slice(0,6).join(' · '),70,490,930);
 ctx.fillText('앱 정리 도우미',70,680);
 await store.share({png:c.toDataURL('image/png').split(',')[1]});
}
function rememberRows(){localStorage.setItem('pendingRows',JSON.stringify(pendingRows));}
async function action(act:string,el:HTMLElement){
 if(act==='usage'){await manager.usageSettings();return;}
 if(act==='refresh'){await refresh();await syncStatus();return;}
 if(act==='resume'){await manager.resumeQueue();return;}
 if(act==='stop'){await manager.stopQueue();return;}
 if(act==='share'){await share();return;}
 if(act==='invite'){
  const r=await register();
  const link=playUrl+'&referrer='+encodeURIComponent('code='+r.code);
  await store.shareText({text:`앱 정리 도우미 초대장이에요!\nGoogle Play에서 설치해 주세요.\n${link}\n초대 코드 ${r.code}\n설치 후 코드가 표시되지 않으면 ‘받은 코드 입력’에서 입력해 주세요.\n내부 테스트 참여 링크 https://play.google.com/apps/internaltest/4701470182208014514`});
  message='초대 링크 공유 화면을 열었습니다';render();return;
 }
 if(act==='claim'){
  const savedInvite=localStorage.getItem('pendingInviteCode');const code=prompt('친구의 초대 코드',savedInvite||'');if(!code)return;
  const own=await register();
  if(code.trim().toUpperCase()===own.code.toUpperCase())throw Error('SELF_REFERRAL');
  const p=await proof('claim');
  const r=await api<{status:string}>('/v1/referrals/claim',{...p,code:code.trim()});
  localStorage.removeItem('pendingInviteCode');
  if(r.status==='pending')localStorage.setItem('claimPending','1');
  message=r.status==='pending'?'초대 코드가 등록되었습니다. 24시간 후 인정 여부를 확인해 주세요.':r.status==='qualified'?'이미 초대가 인정되었습니다.':'초대 상태를 확인해 주세요.';render();return;
 }
 if(act==='qualify'){
  await register();const r=await api<{status:string}>('/v1/referrals/qualify',await proof('qualify'));
  if(r.status==='qualified')localStorage.removeItem('claimPending');
  message=r.status==='qualified'?'초대가 인정되었습니다.':r.status==='rejected'?'초대 인정 조건을 충족하지 못했습니다.':'초대 인정 대기 중입니다.';await syncStatus();return;
 }
 if(act==='demo'&&testAds){
  const result=await watchReward();
  adNote='';
  message=result.earned?'테스트 광고 시청 완료 · 삭제한 앱이 없습니다.':'테스트 광고를 닫았습니다.';
  return;
 }
 if(act==='privacy'){await updateConsent(true);return;}
 if(act==='product'){await checkPrice();return;}
 if(act==='buy'||act==='restore'){
  if(act==='buy'&&!price){await checkPrice();return;}
  if(!configured)throw Error('결제 확인 서버에 연결할 수 없어요.');
  await register();
  let tokens:string[];
  try{
   tokens=act==='buy'?[(await money.buy({accountHash:await accountHash(),price})).purchaseToken]:(await money.restore()).tokens;
  }catch(e){
   if(e instanceof Error&&/PRODUCT_UNAVAILABLE|PRICE_CHANGED/.test(e.message))await checkPrice();
   throw e;
  }
  if(!tokens.length){message='복원할 구매가 없습니다.';return;}
  progress('구매 내역을 서버에서 확인하고 있습니다…');
  for(const purchaseToken of tokens)await api('/v1/iap/verify',{purchaseToken});
  message='광고 영구 제거가 적용됐습니다.';await syncStatus();return;
 }
 if(act==='batch'){
  const chosen=apps.filter(a=>selected.has(a.packageName)&&!a.protected);
  if(!chosen.length)throw Error('앱을 선택하세요');
  if(chosen.length>100)throw Error('한 번에 최대 100개까지 정리할 수 있어요.');
  if(!['idle','done'].includes(queue.state))throw Error('QUEUE_EXISTS');
  if(chosen.length>1)await authorize();
  await beginDeletion(chosen);
 }
}
async function beginDeletion(chosen:AppRow[]){
 if(!chosen.length)return;
 if(!['idle','done'].includes(queue.state))throw Error('QUEUE_EXISTS');
 pendingRows=chosen;rememberRows();
 try{
  if(chosen.length===1)await manager.deleteOne({packageName:chosen[0].packageName});
  else await manager.startBatch({packages:chosen.map(a=>a.packageName),authorized:true});
 }catch(e){pendingRows=[];localStorage.removeItem('pendingRows');throw e;}
}
root.addEventListener('change',e=>{
 const t=e.target as HTMLInputElement;
 if(t.dataset.select){if(t.checked)selected.add(t.dataset.select);else selected.delete(t.dataset.select);render();}
 if(t.id==='sort'||t.id==='filter'||t.id==='category'){if(t.id==='sort')sort=t.value;if(t.id==='filter')filter=t.value;if(t.id==='category')category=t.value;render();}
});
root.addEventListener('input',e=>{const t=e.target as HTMLInputElement;if(t.id==='search'){search=t.value;const pos=t.selectionStart;render();const n=document.querySelector<HTMLInputElement>('#search')!;n.focus();n.setSelectionRange(pos,pos);}});
root.addEventListener('click',async e=>{
 const el=(e.target as HTMLElement).closest<HTMLElement>('button');if(!el||busy)return;
 const act=el.dataset.act;
 const labels:Record<string,string>={product:'Google Play 상품을 확인하고 있습니다…',privacy:'광고 개인정보 설정을 여는 중입니다…',demo:'테스트 광고를 준비하고 있습니다…',invite:'초대 코드를 준비하고 있습니다…',claim:'초대 코드를 확인하고 있습니다…',qualify:'초대 인정 상태를 확인하고 있습니다…',buy:'Google Play 결제를 준비하고 있습니다…',restore:'구매 내역을 확인하고 있습니다…',batch:'선택한 앱을 확인하고 있습니다…',usage:'권한 설정을 여는 중입니다…',refresh:'앱 목록을 불러오고 있습니다…'};
 busy=true;message='';progressText=labels[act||'']||'처리 중입니다…';render();
 try{
  if(el.dataset.delete){await beginDeletion(apps.filter(a=>a.packageName===el.dataset.delete));}
  else if(el.dataset.lock){
   const a=apps.find(x=>x.packageName===el.dataset.lock)!;
   await manager.setLock({packageName:a.packageName,locked:!a.protected});
   await refresh();
   if(a.protected && apps.find(x=>x.packageName===a.packageName)?.protected)message='기본 보호 정책으로 잠금 해제할 수 없습니다';
  } else if(act)await action(act,el);
 }catch(err){
  // Keep the preview failure beside its retry button. Batch failures must be visible from the list.
  if(act!=='demo'||!adNote)showError(err);
 }finally{busy=false;progressText='';render();}
});
async function readInvite(){
 if(!localStorage.getItem('referrerChecked')){
  try{
   const ref=await money.installReferrer();
   if(ref.available){
    if(ref.code && /^[A-Z0-9-]{4,40}$/i.test(ref.code))localStorage.setItem('pendingInviteCode',ref.code);
    localStorage.setItem('referrerChecked','1');render();
   }
  }catch{}
 }
}
async function init(){
 render();
 void readInvite();
 void updateConsent().catch(()=>{});
 void checkPrice();
 await manager.addListener('queueChanged',q=>{void onQueue(q);});
 await refresh();queue=await manager.queueStatus();if(queue.state==='done' && pendingRows.length) await onQueue(queue);render();
 if(configured){
  await syncStatus();
  // Attempt qualification only for a previously claimed invite.
  if(localStorage.getItem('claimPending')==='1'){
   try{await register();await api('/v1/referrals/qualify',await proof('qualify'));localStorage.removeItem('claimPending');await syncStatus();}catch{}
  }
 }
}
window.addEventListener('inviteLink',e=>{
 const raw=(e as CustomEvent<string>).detail||'';const match=raw.match(/[?&]code=([^&]+)/i);
 if(match){localStorage.setItem('pendingInviteCode',decodeURIComponent(match[1]));message='초대 코드가 도착했습니다. 아래에서 코드 입력을 눌러 주세요.';render();}
});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&configured)void syncStatus();});
void init().catch(showError);

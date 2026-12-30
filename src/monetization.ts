const messages:Record<string,string>={
 PRODUCT_UNAVAILABLE:'지금은 광고 제거 상품을 구매할 수 없어요. 잠시 후 다시 확인해 주세요.',
 PRODUCT_UNAVAILABLE_3:'Google Play에서 광고 제거 상품을 찾지 못했어요. 판매가 시작되면 다시 확인해 주세요.',
 PRODUCT_UNAVAILABLE_4:'현재 계정에서 이용할 수 있는 구매 옵션이 없어요. Play 스토어 계정과 국가를 확인해 주세요.',
 PRICE_CHANGED:'가격이 바뀌었어요. 새 가격을 확인한 후 다시 선택해 주세요.',
 BILLING_NETWORK:'Play 스토어와 연결이 끊어졌어요. 연결 후 다시 시도해 주세요.',
 BILLING_UNAVAILABLE:'Google Play 결제를 사용할 수 없어요. Play 스토어 로그인과 업데이트를 확인해 주세요.',
 BILLING_FAILED:'Google Play 응답이 없어요. 잠시 후 다시 시도해 주세요.',
 PURCHASE_BUSY:'이미 결제가 진행 중입니다.',
 PURCHASE_OWNED:'이미 구매한 상품입니다. 구매 복원을 눌러 주세요.',
 PURCHASE_CANCELLED:'결제를 취소했습니다.',
 PURCHASE_PENDING:'결제 승인 대기 중입니다. 승인 후 구매 복원을 눌러 주세요.',
 PURCHASE_BOUND:'다른 기기에서 등록한 구매입니다. 등록한 기기에서 확인해 주세요.',
 PURCHASE_INVALID:'구매를 확인하지 못했어요. 구매한 계정과 기기에서 다시 시도해 주세요.',
 AD_LOAD_FAILED_0:'광고를 불러오지 못했어요. VPN이나 광고 차단 앱이 광고 연결을 막는지 확인한 뒤 다시 시도해 주세요.',
 AD_LOAD_FAILED_1:'광고 요청이 거절됐어요. 광고 단위 설정 확인이 필요합니다.',
 AD_LOAD_FAILED_2:'광고 서버에 연결할 수 없어요. 광고 차단이나 비공개 DNS 사용 여부를 확인하거나 모바일 데이터로 시도해 주세요.',
 AD_LOAD_FAILED_3:'지금 제공할 광고가 없어요. 잠시 후 다시 시도해 주세요.',
 AD_LOAD_FAILED_8:'광고 요청이 너무 많아요. 잠시 후 다시 시도해 주세요.',
 AD_LOAD_FAILED:'광고를 받지 못했어요. 잠시 후 다시 시도해 주세요.',
 AD_LOAD_TIMEOUT:'광고 응답이 지연되고 있어요. 다른 네트워크에서 다시 시도해 주세요.',
 AD_LOAD_EXCEPTION:'광고 요청을 시작하지 못했어요. 앱을 다시 열어 주세요.',
 AD_INIT_TIMEOUT:'광고 서비스 시작 시간이 초과됐어요. 다시 시도해 주세요.',
 AD_INIT_FAILED:'광고 서비스를 시작하지 못했어요. Google Play 서비스를 확인해 주세요.',
 AD_SHOW_FAILED:'광고가 준비됐지만 표시하지 못했어요. 앱을 연 상태로 다시 시도해 주세요.',
 AD_INTERRUPTED:'앱이 백그라운드로 이동해 광고 표시를 중단했어요. 다시 시도해 주세요.',
 AD_BUILD_MISMATCH:'광고 설정이 설치 버전과 일치하지 않아요. 앱을 업데이트해 주세요.',
 AD_BUSY:'이미 광고를 준비하고 있어요.',
 CONSENT_FAILED:'광고 개인정보 설정을 불러오지 못했어요. 다시 시도해 주세요.',
 CONSENT_REQUIRED:'광고 개인정보 설정을 확인해야 해요. 앱은 하나씩 정리할 수 있어요.',
 QUEUE_EXISTS:'진행 중인 정리를 먼저 완료하거나 중단해 주세요.'
};
export function monetizationError(raw:string){
 const match=/^([A-Z_]+?)(?:_(-?\d+))?$/.exec(raw);
 if(!match)return;
 const [,name,code]=match;
 const reason=messages[raw]??messages[name];
 if(!reason)return;
 if(name==='PRODUCT_UNAVAILABLE')return reason;
 return code===undefined?reason:reason+' ('+ (name.startsWith('AD_')?'광고':name.startsWith('CONSENT')?'동의':name.startsWith('PRODUCT')?'상품':'결제')+' 코드 '+code+')';
}

export async function needsReward(request:()=>Promise<{authorized:boolean}>,register:()=>Promise<unknown>){
 for(let attempt=0; ; attempt++){
  try{
   const result=await request();
   if(result.authorized!==true)throw Error('정리 권한을 확인하지 못했어요.');
   return false;
  }catch(error){
   if(!(error instanceof Error))throw error;
   if(error.message==='REWARD_REQUIRED')return true;
   if(attempt!==0||error.message!=='DEVICE_REQUIRED')throw error;
   await register();
  }
 }
}

export async function requireReward(show:()=>Promise<{earned:boolean}>){
 const result=await show();
 if(result.earned!==true)throw Error('광고를 끝까지 봐야 여러 앱을 정리할 수 있어요. 삭제는 시작하지 않았습니다.');
}

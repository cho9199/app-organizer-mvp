# 통합 설계 및 API

## 구성

| 구성 | 책임 |
|---|---|
| WebView TypeScript | 앱 목록 표시, 검색·정렬, 선택, 광고 흐름, 결과 이미지 |
| Kotlin | PackageManager, UsageStats, 시스템 삭제 확인, 250ms 대기, 큐 복구, 광고·결제 SDK |
| Node + PostgreSQL | Supabase JWT 사용자 확인, 기기 귀속, Google 검증, 초대·패스 트랜잭션 |
| AdMob | 보상 콜백과 서명된 SSV |
| Google Play | Integrity verdict, 일회성 상품 구매 확인·승인 |

단일 삭제는 로컬에서 보호 여부 확인 후 ACTION_DELETE를 실행한다. Android가 매번 사용자 확인을 요구한다. 삭제 결과는 시스템 콜백 250ms 후 PackageManager를 재조회해 판정한다. 취소 또는 잔존 3회 연속이면 일시 중지한다. 삭제 성공 시 연속 취소 수를 0으로 초기화한다. 큐는 매 단계 SharedPreferences에 저장한다. 화면이 백그라운드에 있으면 다음 인텐트를 시작하지 않는다. 프로세스 종료로 결과가 유실되면 사용자가 재개를 눌러 설치 여부를 재확인한다. 시스템 UI를 자동 클릭하지 않는다.

일괄 삭제는 서버에서 활성 패스 또는 광고 SSV 확인 결과를 검증한 뒤 시작한다. SDK onUserEarnedReward에 해당하는 보상 콜백과 서버 SSV가 모두 필요하다. SSV를 2초 간격 최대 15회 확인한다. 광고 로드 실패, 네트워크 장애, SSV 지연이면 일괄 실행을 막고 재시도를 안내한다. 단일 삭제는 계속 무료다. 앱 수정 시 로컬 브릿지의 authorized 값은 우회 가능하므로 이는 수익화 UX 경계이며 OS 권한 경계는 아니다.

## 보호 및 사용 기록

시스템 앱, 자기 앱, HOME 앱, 은행·인증·통신사 관련 패키지 키워드, 사용자가 잠근 앱은 삭제하지 않는다. 키워드 분류는 완전하지 않다. 사용자가 은행 앱을 수동 보호할 수 있다. 시스템 보호는 해제할 수 없다. 검색과 분류는 기기에서만 수행한다. 앱 용량은 사용 기록 권한이 있으면 StorageStats의 appBytes+dataBytes, 없으면 base APK 파일 크기를 표시한다. 캐시와 분할 APK 및 실제 확보 공간과 차이가 있다. 미사용 후보는 30일 기준이며 권한이 없으면 판정하지 않는다. 사용 기록 조회 범위는 90일이다. 기록이 없으면 설치 후 30일이 지난 앱만 후보로 표시한다. 공유 카드에는 개수, 카테고리, 추정 용량만 담는다.

## 초대 정책

익명 Supabase 사용자와 서버 HMAC(App Set ID)을 1:1로 묶는다. 기기 등록·초대 귀속·인정 시 각각 Play Integrity 토큰을 검증한다. 서버가 발급한 32바이트 nonce는 사용자·행동·기기 해시에 묶이고 10분 유효하며 성공 시 한 번만 소비된다. Google 응답의 패키지, nonce, 5분 이내 시각, PLAY_RECOGNIZED, MEETS_DEVICE_INTEGRITY, LICENSED를 확인한다.

초대 코드는 한 피추천인에게 한 번만 귀속된다. 동일 사용자·동일 기기 귀속은 거절한다. 이 버전은 최소 24시간 경과를 인정 조건으로 선택한다. 초대 코드 귀속 후 24시간이 지나 다시 인정 확인을 요청해야 한다. 클라이언트가 보고하는 삭제 횟수만으로는 실제 시스템 삭제를 증명할 수 없어 즉시 인정은 구현하지 않았다.

추천인 기준 한국 날짜 하루 최대 3명, 누적 최대 30명이다. 추천인 행을 FOR UPDATE로 잠근 뒤 카운트를 재조회한다. 3, 6, 9명 등 3의 배수에서 고유 milestone 패스를 발급한다. 만료는 서버 now()+14 days이며 중복 요청은 패스를 추가하지 않는다. 기간은 누적 연장하지 않고 해당 발급 시점부터 계산한다. 평생권은 구매 검증만 발급한다.

App Set ID는 영구 하드웨어 식별자가 아니다. 재설치나 Google 정책·기기 상태에 따라 변경될 수 있고 클라이언트가 제출하는 ID 자체의 진위를 Integrity가 보증하지 않는다. 따라서 다계정·공장 초기화 공격을 완전히 차단할 수 없다. 동일 기기 충돌 시 자동 계정 이전을 금지한다. 실제 서비스에는 로그인 계정 복구와 수동 이의신청을 추가한다. 의심 이벤트는 devices.flags, referral_events.flag에 기록할 수 있으며 현재 자동 플래그는 INVITER_CAP이다.

## DB

| 테이블 | 핵심 제약 |
|---|---|
| devices | user_id, appset_hash 각각 UNIQUE |
| referral_codes | code PK, device_id UNIQUE |
| referral_events | invitee_id UNIQUE, inviter != invitee, pending/qualified/rejected |
| entitlement_passes | device/source/milestone UNIQUE, referral 만료 시각 |
| challenges | nonce PK, user/action/hash/만료/소비 |
| ad_rewards | nonce PK, Google transaction_id UNIQUE |
| purchases | 토큰 SHA256 PK, 기기 귀속 |
| idempotency | 사용자/경로/키 PK, 요청 해시 및 응답 |
| rate_limits | 사용자/분 버킷 PK |

RLS를 활성화하고 모바일 직접 접근 정책은 만들지 않는다. 서버 전용 DB 계정을 사용한다. 1분당 인증 요청 60회 초과는 429다. 운영에서는 인증 전 IP 제한을 게이트웨이에 추가한다. idempotency는 7일, rate_limits는 1일, 만료된 challenges는 연결된 ad_rewards 보존 기간 이후 삭제하는 정기 작업을 추가한다. DB와 로그에 앱 목록을 전송하지 않는다.

## API 계약

모든 POST는 Authorization: Bearer <Supabase access_token>, Idempotency-Key: 16~100자 영숫자/_/- 를 요구한다. 같은 키와 같은 JSON 본문은 저장된 응답을 반환한다. 다른 본문은 409다. 같은 요청의 네트워크 재시도에는 동일 키를 사용한다. 현재 UI는 각 새 시도에 새 키를 생성한다.

| 메서드 및 경로 | 요청 | 성공 응답 |
|---|---|---|
| POST /v1/challenges | action=register/claim/qualify/ad, appSetId | nonce, expiresIn=600 |
| POST /v1/referrals/register | appSetId, nonce, integrityToken | deviceId, code |
| POST /v1/referrals/claim | 위 증명 + code | status=pending, qualifyAfterHours=24 |
| POST /v1/referrals/qualify | 위 증명 | status, passIssued |
| GET /v1/entitlements/status | 없음 | serverTime, passExpiresAt, lifetime, qualified, code, cacheTtlSeconds=300 |
| POST /v1/ads/challenge | 빈 객체 | customData |
| GET /v1/ads/status?nonce=... | 없음 | verified |
| GET /v1/ads/ssv | Google 서명 쿼리 | HTTP 200 |
| POST /v1/batch/authorize | nonce 선택 | authorized, source=pass/ad |
| POST /v1/iap/verify | purchaseToken | lifetime=true |

401 UNAUTHENTICATED, 403 INTEGRITY_REJECTED/SELF_REFERRAL/REWARD_REQUIRED/PURCHASE_INVALID, 404 CODE_NOT_FOUND/NO_ATTRIBUTION, 409 CHALLENGE_INVALID/DEVICE_ALREADY_BOUND/WAIT_24H/ALREADY_ATTRIBUTED/IDEMPOTENCY_CONFLICT, 429 RATE_LIMIT, 503 SERVICE_UNAVAILABLE. 오류 본문은 {"error":"코드"} 형식이다.

SSV 서명을 Google 공개키로 검증하고 광고 단위와 보상 항목을 확인한다. 광고 보상은 한 번만 소비한다. SSV 지연 후 재시도를 위한 동일 nonce 보존 UX는 추가 개선 대상이다. 결제는 Google Android Publisher API로 구매 상태와 obfuscatedAccountId를 확인하고 승인한다. 서버가 구매 토큰을 다른 기기에 재귀속하지 않는다. 환불·취소에 대한 RTDN 및 정기 재검증은 출시 전 필요하다.

## 비용 및 운영

초기에는 API 컨테이너 1개와 PostgreSQL 1개로 시작한다. 서버 풀은 최대 5개 연결이다. Supabase 무료 플랜 및 서버리스 무료 한도는 배포 전에 콘솔에서 확인한다. 트래픽, DB 저장량, Google API 할당량과 유료 전환을 모니터링한다. 초대 검증은 행동당 Integrity 호출 1회다. 앱별 사용 기록이나 패키지 이름은 서버로 보내지 않는다.

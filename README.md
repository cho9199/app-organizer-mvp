# 앱 정리 도우미 MVP

Android 전용 Capacitor 6 + TypeScript + Kotlin 프로젝트다. 서버는 Node.js 22와 PostgreSQL(Supabase) 기반이다. 개발 폴더의 Android 소스와 native/java의 원본을 함께 관리한다. Kotlin 수정 후 npm run android:setup으로 Android에 복사한다.

## Windows 설치

압축을 풀고 PowerShell에서 프로젝트 폴더를 연다.

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1
cd E:\project\app-organizer
npm.cmd test
```

대상이 이미 있으면 덮어쓰지 않는다. 다른 위치는 -Destination으로 지정한다. Node.js 22, Git, JDK 17, Android Studio와 SDK Platform 36 및 Build Tools가 필요하다. Android SDK 경로는 Android Studio 또는 ANDROID_HOME으로 설정한다. 설치 스크립트의 -BuildDebug 옵션으로 APK 빌드를 함께 실행할 수 있다. 최초 Gradle 실행에는 인터넷 연결이 필요하다.

```powershell
npm.cmd run android:setup
npm.cmd run build:internal
npm.cmd run android:sync
cd android
.\gradlew.bat :app:assembleDebug
```

APK 경로는 android/app/build/outputs/apk/debug/app-debug.apk다. 릴리스 서명은 Android Studio의 Generate Signed Bundle에서 설정한다. 개인 키는 저장소에 넣지 않는다.

## 서버 준비

1. Supabase 프로젝트를 만들고 익명 로그인을 활성화한다. SQL Editor에서 server/schema.sql을 한 번 실행한다. 서버 DB 연결 계정은 테이블 소유 권한을 갖게 하고 모바일에 DB 자격증명을 배포하지 않는다.
2. Google Cloud에서 Play Integrity API와 Android Publisher API를 활성화하고 Play Console에서 서비스 계정에 앱 접근 및 주문 조회 권한을 부여한다. 패키지명과 Play 등록 앱이 일치해야 한다.
3. server/.env.example을 참고해 서버 환경 변수를 설정한다. GOOGLE_APPLICATION_CREDENTIALS는 서버 비밀 파일 경로다. DEVICE_HASH_SECRET은 32자 이상 랜덤 값을 사용하고 변경 시 기존 기기 매칭이 깨진다.
4. 서버에서 npm ci 후 node --env-file=.env index.mjs 실행. 서버리스 컨테이너 또는 요청당 과금 서비스에 HTTPS로 배포한다. DB는 Supabase 연결 풀러의 트랜잭션 모드를 사용할 수 있다. 세션 수준 잠금은 사용하지 않는다.
5. 루트 .env에 .env.example의 값을 채운다. AdMob의 Android 앱 ID와 광고 단위 ID는 `native/ads.gradle`에서 빌드별로 관리한다. 운영 광고의 SSV URL은 `https://서버/v1/ads/ssv`, 보상 항목은 `batch`, 수량은 1로 설정한다. 서버의 `ADMOB_AD_UNIT`과 SSV 콜백의 `ad_unit` 값이 일치하는지 확인한다. UMP 동의 정보를 갱신하고 광고 요청이 허용된 뒤에만 광고를 요청한다. 앱 한 개씩 정리할 때는 광고가 없다.
6. Play Console에서 판매자 계정 설정 후 `remove_ads_lifetime` 비소모성 일회성 상품의 한국 구매 옵션을 1,900원에 활성화한다. 내부 테스트 트랙에서 설치한 Play 인식 앱과 라이선스 테스터로 검증한다. 일반 사이드로드 디버그 앱은 Integrity 검증을 통과하지 못한다. 이 경우에도 단일 삭제는 사용할 수 있다.

## 출시 전 체크리스트

- 운영 빌드에서 `-PorganizerInternal=true`를 빼고, AdMob의 앱관리 Android 앱 및 보상형 광고 단위와 `native/ads.gradle`의 운영 ID를 대조한다.
- AdMob에서 유럽 규정 메시지를 작성·게시하고, UMP 동의 폼이 실제 패키지 앱 ID에 연결됐는지 확인한다.
- Supabase에서 익명 로그인을 켜고 `server/schema.sql`을 실행한다. DB 비밀번호와 Google 서비스 계정 키는 APK나 저장소에 넣지 않는다.
- Play Console에 `com.cho.apporganizer` 앱과 `remove_ads_lifetime` 일회성 상품을 만들고, 서비스 계정에 주문 조회 권한을 준다.
- 내부 테스트 트랙에 서명된 AAB를 올려 광고 보상, 구매, 구매 복원, 서버 검증을 테스트한다. 실광고 클릭은 하지 않는다.
- Play 정책의 `QUERY_ALL_PACKAGES`, 앱 삭제 기능, 개인정보처리방침 URL, Data safety, 콘텐츠 등급, 스크린샷을 제출 전에 검토한다.
- 출시 산출물은 `npm run build`, `npm run android:sync`, `android\\gradlew.bat :app:bundleRelease` 순서로 만든다. 개인 키와 `google-services`/서비스 계정 파일은 저장소 밖에 둔다.
- 앱 실행 시 Google Play의 업데이트 가능 여부를 확인해 즉시 업데이트를 시작한다. 즉시 업데이트가 허용되지 않는 기기에서는 Play Console 내부 테스트/정식 트랙에서 업데이트를 배포해야 하며, 스토어 밖 APK 설치본은 자동 업데이트 대상이 아니다.

## 구현 위치

| 경로 | 내용 |
|---|---|
| native/java/AppManagerPlugin.kt | 목록, 보호, 사용 기록 설정, 삭제 대기열 |
| native/java/MonetizationPlugin.kt | App Set ID, Integrity, 보상 광고, Play Billing |
| native/java/PrivateStorePlugin.kt | Android Keystore 기반 세션 저장, 이미지 공유 |
| android/app/proguard-rules.pro | 브릿지 및 콜백 keep |
| src/bridge.ts | Capacitor 타입 |
| src/api.ts | 익명 세션, 챌린지, API |
| src/main.ts | 목록 UI, 큐, 공유, 패스 |
| server/index.mjs | 인증, 검증, 트랜잭션, 광고 SSV, 구매 |
| server/schema.sql | PostgreSQL 스키마 |
| docs/architecture.md | 데이터 흐름, API 계약 및 정책 |
| docs/qa.md | 심사 소명 초안 및 테스트 |

## 검증 범위

### 내부 테스트 버전

내부 테스트에서는 웹과 Android 빌드를 모두 테스트 모드로 지정한다. 두 설정이 다르면 보상 광고 표시를 차단한다.

```powershell
npm.cmd run build:internal
npm.cmd run android:sync
Set-Location android
.\gradlew.bat -PorganizerInternal=true :app:bundleRelease :app:assembleRelease
```

‘테스트 광고 보기’는 삭제를 시작하지 않는다. 로드 실패 시 Google 보상형 전면 테스트 광고로 한 번 재시도한다. 기기를 연결한 상태에서 `adb logcat -s OrganizerAds PlayBilling`으로 SDK 오류를 확인한다.

이 모드는 Google 테스트 보상 광고를 끝까지 시청하면 해당 기기에서 정리를 진행한다. 테스트 광고에는 운영 서버의 보상 검증을 적용하지 않으므로 **이 빌드를 정식 출시로 승급하지 않는다**. 운영용은 반드시 `npm run build`로 별도 생성하고 실제 광고 단위와 SSV 설정을 확인한다.

초대 공유는 Google Play 상세 페이지에 설치 경로 코드를 포함한다. 앱은 첫 실행에서 Play Install Referrer를 읽고 코드 입력 화면에 제안한다. 내부 테스트 참여 자격이 없는 계정은 설치할 수 없으며, 코드가 전달되지 않으면 공유된 코드를 직접 입력한다. 자기 기기의 코드는 등록할 수 없다.

광고 제거 구매는 Play Console 판매자 계정 설정과 활성화된 `remove_ads_lifetime` 일회성 상품이 필요하다. 한국 판매 가격은 1,900원으로 설정한다. 앱은 Google Play가 반환한 가격만 표시한다. 판매자 계정의 결제 프로필과 약관은 계정 소유자가 설정해야 한다. 테스트 계정을 라이선스 테스터에 추가하고 Play에서 설치한 버전으로 구매·복원을 확인한다.

상품 조회 시 `UnfetchedProduct.StatusCode` 3은 상품을 찾을 수 없다는 뜻이다. 상품 ID, 유형(INAPP), 등록 상태와 반영 시간을 확인한다. 4는 계정에 제공할 수 있는 구매 옵션이 없는 경우다. [Google Play 상태 코드](https://developer.android.com/reference/com/android/billingclient/api/UnfetchedProduct.StatusCode)

테스트 광고가 오류 0으로 실패하면 VPN 또는 DNS 필터의 광고 차단 여부도 확인한다. 오류 번호만으로 차단 여부를 단정할 수 없다. 정리할 앱을 선택하지 않고 ‘테스트 광고 보기’로 재확인할 수 있다.

[개인정보처리방침](https://cho9199.github.io/privacy-app-organizer.html)은 공개 사이트의 `privacy-app-organizer.html`에 게시한다. 변경 시 `docs/privacy-policy.html`과 같은 내용으로 유지한다.

`npm test`는 정책 단위 테스트와 모의 Android 브리지에서 실행하는 광고·구매 UI 테스트를 포함한다. npm run build는 TypeScript와 웹 번들을 검증한다. 실제 삭제 인텐트, 광고 SSV, Play 결제, 기기 무결성 및 Android 릴리스 빌드는 SDK와 Play 내부 테스트 환경에서 검증해야 한다. 익명 계정이 유실된 재설치에서는 동일 기기를 새 계정에 자동 연결하지 않는다. 계정 복구 기능과 환불 알림 연동은 출시 전 추가해야 한다.

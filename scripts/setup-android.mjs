import {existsSync,readFileSync,writeFileSync,mkdirSync,copyFileSync,readdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
const run=(cmd,args)=>execFileSync(cmd,args,{stdio:'inherit',shell:process.platform==='win32'});
const write=(p,s)=>writeFileSync(p,s);
const edit=(p,fn)=>write(p,fn(readFileSync(p,'utf8')));
if(!existsSync('android')) run('npx',['cap','add','android']);
const base='android/app/src/main';
const java=base+'/java/com/cho/apporganizer';
mkdirSync(java,{recursive:true});
for(const f of readdirSync('native/java')) copyFileSync('native/java/'+f,java+'/'+f);
write(java+'/MainActivity.java',`package com.cho.apporganizer;
import android.os.Bundle;
import com.google.android.play.core.appupdate.AppUpdateManager;
import com.google.android.play.core.appupdate.AppUpdateManagerFactory;
import com.google.android.play.core.install.model.AppUpdateType;
import com.google.android.play.core.install.model.UpdateAvailability;
import com.getcapacitor.BridgeActivity;
public class MainActivity extends BridgeActivity {
 @Override public void onCreate(Bundle savedInstanceState) {
  registerPlugin(AppManagerPlugin.class);
  registerPlugin(MonetizationPlugin.class);
  registerPlugin(PrivateStorePlugin.class);
  super.onCreate(savedInstanceState);
  AppUpdateManager manager = AppUpdateManagerFactory.create(this);
  manager.getAppUpdateInfo().addOnSuccessListener(info -> {
   if (info.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE
       && info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE)) {
    manager.startUpdateFlowForResult(info, AppUpdateType.IMMEDIATE, this, 9001);
   }
  });
 }
}
`);
edit('android/build.gradle',s=>s.includes('kotlin-gradle-plugin')?s:s.replace("classpath 'com.android.tools.build:gradle:8.2.1'","classpath 'com.android.tools.build:gradle:8.10.1'\n        classpath 'org.jetbrains.kotlin:kotlin-gradle-plugin:2.1.20'"));
edit('android/app/build.gradle',s=>s.includes('play-services-ads')?s:s.replace("apply plugin: 'com.android.application'","apply plugin: 'com.android.application'\napply plugin: 'kotlin-android'").replace('dependencies {',`dependencies {
    implementation 'org.jetbrains.kotlin:kotlin-stdlib:2.1.20'
    implementation 'com.google.android.gms:play-services-ads:23.6.0'
    implementation 'com.google.android.ump:user-messaging-platform:3.1.0'
    implementation 'com.google.android.gms:play-services-appset:16.1.0'
    implementation 'com.google.android.play:integrity:1.4.0'
    implementation 'com.android.billingclient:billing:8.0.0'
    implementation 'com.google.android.play:app-update:2.1.0'`).replace('minifyEnabled false','minifyEnabled true').replace("getDefaultProguardFile('proguard-android.txt')","getDefaultProguardFile('proguard-android-optimize.txt')").replace('versionCode 1',`manifestPlaceholders = [admobAppId: project.findProperty('ADMOB_APP_ID') ?: 'ca-app-pub-3940256099942544~3347511713']
        versionCode 1`));
edit('android/variables.gradle',s=>s.replace('minSdkVersion = 22','minSdkVersion = 23').replace('compileSdkVersion = 34','compileSdkVersion = 36').replace('targetSdkVersion = 34','targetSdkVersion = 36'));
edit(base+'/AndroidManifest.xml',s=>s.includes('QUERY_ALL_PACKAGES')?s:s.replace('<application','<uses-permission android:name="android.permission.QUERY_ALL_PACKAGES" />\n    <uses-permission android:name="android.permission.REQUEST_DELETE_PACKAGES" />\n    <uses-permission android:name="android.permission.PACKAGE_USAGE_STATS" />\n    <application').replace('android:allowBackup="true"','android:allowBackup="false" android:usesCleartextTraffic="false"').replace('<activity','<meta-data android:name="com.google.android.gms.ads.APPLICATION_ID" android:value="\${admobAppId}" />\n        <activity'));
mkdirSync(base+'/res/xml',{recursive:true});
write(base+'/res/xml/file_paths.xml','<?xml version="1.0" encoding="utf-8"?><paths><cache-path name="shares" path="shares/" /></paths>');
copyFileSync('native/proguard-rules.pro','android/app/proguard-rules.pro');
console.log('Android overlay installed. Run npm run build, then npm run android:sync.');

edit('android/gradle/wrapper/gradle-wrapper.properties',s=>s.replace(/gradle-8\.2\.1-(all|bin)\.zip/g,'gradle-8.11.1-bin.zip'));

edit('android/app/build.gradle',s=>s.includes('jvmTarget')?s:s.replace('android {','android {\n    kotlinOptions { jvmTarget = "17" }'));

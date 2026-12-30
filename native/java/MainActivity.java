package com.cho.apporganizer;
import android.os.Bundle;
import android.content.Intent;
import android.net.Uri;
import android.view.View;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.google.android.play.core.appupdate.AppUpdateManager;
import com.google.android.play.core.appupdate.AppUpdateManagerFactory;
import com.google.android.play.core.install.model.AppUpdateType;
import com.google.android.play.core.install.model.UpdateAvailability;
import com.getcapacitor.BridgeActivity;
public class MainActivity extends BridgeActivity {
 private static final int UPDATE_REQUEST = 9001;
 @Override public void onCreate(Bundle savedInstanceState) {
  registerPlugin(AppManagerPlugin.class);
  registerPlugin(MonetizationPlugin.class);
  registerPlugin(PrivateStorePlugin.class);
  super.onCreate(savedInstanceState);
  applySafeArea();
  deliverInvite(getIntent());
  AppUpdateManager manager = AppUpdateManagerFactory.create(this);
  manager.getAppUpdateInfo().addOnSuccessListener(info -> {
   if (info.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE
       && info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE)) {
    try {
     manager.startUpdateFlowForResult(info, AppUpdateType.IMMEDIATE, this, UPDATE_REQUEST);
    } catch (android.content.IntentSender.SendIntentException ignored) {
     // Keep the current app usable when an in-app update cannot be started.
    }
   }
  });
 }
 private void applySafeArea() {
  // Android 15+ draws the WebView under system bars. Pad its host so scrolling
  // content and fixed controls both stay inside the usable screen.
  View content = findViewById(android.R.id.content);
  WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
  content.setBackgroundColor(0xff081417);
  WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), content);
  controller.setAppearanceLightStatusBars(false);
  controller.setAppearanceLightNavigationBars(false);
  ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
   Insets safe = insets.getInsets(WindowInsetsCompat.Type.systemBars()
       | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
   view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
   return WindowInsetsCompat.CONSUMED;
  });
  ViewCompat.requestApplyInsets(content);
 }
 @Override public void onNewIntent(Intent intent) {
  super.onNewIntent(intent);
  setIntent(intent);
  deliverInvite(intent);
 }
 private void deliverInvite(Intent intent) {
  Uri uri=intent == null ? null : intent.getData();
  if(uri == null || getBridge() == null || getBridge().getWebView() == null) return;
  String url=org.json.JSONObject.quote(uri.toString());
  getBridge().getWebView().post(() -> getBridge().getWebView().evaluateJavascript(
    "window.dispatchEvent(new CustomEvent('inviteLink',{detail:"+url+"}))", null));
 }
}

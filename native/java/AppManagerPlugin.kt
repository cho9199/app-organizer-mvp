package com.cho.apporganizer

import android.app.Activity
import android.app.AppOpsManager
import android.app.usage.UsageStatsManager
import android.app.usage.StorageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import com.getcapacitor.*
import com.getcapacitor.annotation.*
import androidx.activity.result.ActivityResult
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

@CapacitorPlugin(name = "AppManager")
class AppManagerPlugin : Plugin() {
    private val prefs get() = context.getSharedPreferences("organizer", Context.MODE_PRIVATE)
    private val pm get() = context.packageManager
    private val handler = Handler(Looper.getMainLooper())
    private var foreground = false
    private var active = false
    private var pendingCall: PluginCall? = null
    private val sensitive = listOf("bank", "banking", "kbank", "kakao.bank", "toss", "pay", "wallet", "auth", "cert", "otp", "pass", "samsung.android.dialer", "launcher", "com.android.phone", "uplus", "skt", "kt.")
    override fun handleOnResume() { foreground = true; schedule() }
    override fun handleOnPause() { foreground = false }
    override fun handleOnDestroy() { handler.removeCallbacksAndMessages(null) }
    private fun usageAllowed(): Boolean {
        val ops = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
        return ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, android.os.Process.myUid(), context.packageName) == AppOpsManager.MODE_ALLOWED
    }
    private fun protectedApp(pkg: String, info: ApplicationInfo? = null): Boolean {
        if (pkg == context.packageName || info != null && info.flags and ApplicationInfo.FLAG_SYSTEM != 0) return true
        val lower = pkg.lowercase()
        if (sensitive.any { lower.contains(it) }) return true
        val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        if (pm.queryIntentActivities(home, PackageManager.MATCH_DEFAULT_ONLY).any { it.activityInfo.packageName == pkg }) return true
        return prefs.getStringSet("locks", emptySet())?.contains(pkg) == true
    }
    private fun category(info: ApplicationInfo): String {
        val p=info.packageName.lowercase()
        if(listOf("baemin","yogiyo","delivery","coupangeats").any { p.contains(it) }) return "배달"
        if(listOf("coupang","shopping","gmarket","auction").any { p.contains(it) }) return "쇼핑"
        if(p.contains("camera")) return "카메라"
        if (Build.VERSION.SDK_INT >= 26) return when(info.category) {
            ApplicationInfo.CATEGORY_SOCIAL -> "소셜"
            ApplicationInfo.CATEGORY_GAME -> "게임"
            ApplicationInfo.CATEGORY_IMAGE -> "사진"
            ApplicationInfo.CATEGORY_MAPS -> "지도"
            ApplicationInfo.CATEGORY_AUDIO, ApplicationInfo.CATEGORY_VIDEO -> "미디어"
            ApplicationInfo.CATEGORY_PRODUCTIVITY -> "생산성"
            else -> "기타"
        }
        return "기타"
    }
    @PluginMethod fun list(call: PluginCall) {
        try {
            val allowed = usageAllowed()
            val now = System.currentTimeMillis()
            val usage = if (allowed) (context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager)
                .queryAndAggregateUsageStats(now - 90L*86400000, now) else emptyMap()
            val rows = JSArray()
            for (p in pm.getInstalledPackages(0)) {
                val info = p.applicationInfo ?: continue
                val pkg = p.packageName
                var bytes = File(info.sourceDir).length()
                var sizeKind = "apk"
                if (allowed && Build.VERSION.SDK_INT >= 26) {
                    try {
                        val stats = context.getSystemService(Context.STORAGE_STATS_SERVICE) as StorageStatsManager
                        val s = stats.queryStatsForPackage(info.storageUuid ?: android.os.storage.StorageManager.UUID_DEFAULT, pkg, android.os.Process.myUserHandle())
                        bytes = s.appBytes + s.dataBytes
                        sizeKind = "storage"
                    } catch (_: Exception) {}
                }
                val last = usage[pkg]?.lastTimeUsed ?: 0L
                rows.put(JSONObject().put("packageName",pkg).put("label",pm.getApplicationLabel(info).toString())
                    .put("bytes",bytes).put("sizeKind",sizeKind).put("installedAt",p.firstInstallTime)
                    .put("lastUsedAt", if(last > 0) last else JSONObject.NULL)
                    .put("category",category(info)).put("protected",protectedApp(pkg,info))
                    .put("system",info.flags and ApplicationInfo.FLAG_SYSTEM != 0))
            }
            call.resolve(JSObject().put("apps",rows).put("usageAllowed",allowed))
        } catch(e: Exception) { call.reject("LIST_FAILED", e) }
    }
    @PluginMethod fun usageSettings(call: PluginCall) {
        try { context.startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); call.resolve() }
        catch(e: Exception) { call.reject("SETTINGS_UNAVAILABLE",e) }
    }
    @PluginMethod fun setLock(call: PluginCall) {
        val pkg = call.getString("packageName") ?: return call.reject("INVALID_PACKAGE")
        val locked = call.getBoolean("locked") ?: true
        val locks = prefs.getStringSet("locks", emptySet())!!.toMutableSet()
        if (locked) locks.add(pkg) else locks.remove(pkg)
        prefs.edit().putStringSet("locks",locks).apply()
        call.resolve()
    }
    private fun eligible(pkg: String): Boolean {
        if (!pkg.matches(Regex("[A-Za-z0-9_]+(\\.[A-Za-z0-9_]+)+"))) return false
        return try { !protectedApp(pkg,pm.getApplicationInfo(pkg,0)) } catch (_: Exception) { false }
    }
    @PluginMethod fun deleteOne(call: PluginCall) {
        val pkg = call.getString("packageName") ?: return call.reject("INVALID_PACKAGE")
        if (!eligible(pkg)) return call.reject("PROTECTED_OR_MISSING")
        val q = JSONObject().put("id",java.util.UUID.randomUUID().toString()).put("items",JSONArray().put(pkg)).put("index",0).put("deleted",0)
            .put("cancelled",0).put("streak",0).put("state","ready").put("mode","single")
        if (read()?.optString("state") in listOf("ready","waiting","paused")) return call.reject("QUEUE_EXISTS")
        pendingCall = call; save(q); schedule(); call.resolve()
    }
    // The server-issued short-lived permit is checked by the UI before calling this method.
    // This is a local UX gate. A modified client can bypass local uninstall UI.
    @PluginMethod fun startBatch(call: PluginCall) {
        if (call.getBoolean("authorized") != true) return call.reject("AUTH_REQUIRED")
        val arr = call.getArray("packages") ?: return call.reject("INVALID_PACKAGES")
        if (arr.length() !in 2..100) return call.reject("INVALID_COUNT")
        if (read()?.optString("state") in listOf("ready","waiting","paused")) return call.reject("QUEUE_EXISTS")
        val items = JSONArray()
        val seen = mutableSetOf<String>()
        for (i in 0 until arr.length()) {
            val pkg = arr.optString(i)
            if (!seen.add(pkg) || !eligible(pkg)) return call.reject("PROTECTED_OR_INVALID")
            items.put(pkg)
        }
        pendingCall = call
        save(JSONObject().put("id",java.util.UUID.randomUUID().toString()).put("items",items).put("index",0).put("deleted",0).put("cancelled",0).put("streak",0).put("state","ready").put("mode","batch"))
        schedule(); call.resolve()
    }
    private fun read(): JSONObject? = try { prefs.getString("queue",null)?.let { JSONObject(it) } } catch (_: Exception) { null }
    private fun save(q: JSONObject) { prefs.edit().putString("queue",q.toString()).commit(); notifyListeners("queueChanged",JSObject(q.toString())) }
    @PluginMethod fun queueStatus(call: PluginCall) { call.resolve(JSObject((read() ?: JSONObject().put("state","idle")).toString())) }
    @PluginMethod fun resumeQueue(call: PluginCall) {
        pendingCall = call
        val q = read() ?: return call.resolve()
        if (q.optString("state") == "paused" || q.optString("state") == "waiting" && !active) {
            if(q.optString("state") == "waiting") reconcile(q)
            if(q.optString("state") != "done") { q.put("state","ready"); q.put("streak",0); save(q) }
        }
        schedule(); call.resolve()
    }
    @PluginMethod fun stopQueue(call: PluginCall) {
        val q = read()
        if (q != null) {
            if (q.optString("state") == "waiting" && active) q.put("stopRequested",true)
            else q.put("state","done")
            save(q)
        }
        call.resolve()
    }
    private fun schedule() { handler.postDelayed({ step() },250) }
    private fun step() {
        if(!foreground || active) return
        val q = read() ?: return
        if(q.optString("state") != "ready") return
        val items = q.getJSONArray("items")
        val index = q.getInt("index")
        if(index >= items.length()) { q.put("state","done"); save(q); return }
        val pkg = items.getString(index)
        if (!eligible(pkg)) {
            q.put("index",index+1); save(q); schedule(); return
        }
        q.put("state","waiting"); save(q); active = true
        try {
            val intent = Intent(Intent.ACTION_DELETE, Uri.parse("package:" + pkg))
            intent.putExtra(Intent.EXTRA_RETURN_RESULT,true)
            val call = pendingCall ?: throw IllegalStateException("Resume required")
            startActivityForResult(call,intent,"deleteResult")
        } catch (_: Exception) {
            active = false; q.put("state","paused"); save(q)
        }
    }
    @ActivityCallback private fun deleteResult(call: PluginCall?, result: ActivityResult) {
        handler.postDelayed({
            active = false
            val q = read() ?: return@postDelayed
            if(q.optString("state") != "waiting") return@postDelayed
            reconcile(q)
            save(q); schedule()
        },250)
    }
    private fun reconcile(q: JSONObject) {
        val i=q.getInt("index"); val items=q.getJSONArray("items")
        if(i >= items.length()) { q.put("state","done"); return }
        val pkg=items.getString(i)
        val exists=try { pm.getPackageInfo(pkg,0); true } catch (_: PackageManager.NameNotFoundException) { false }
        if(!exists) {
            q.put("deleted",q.optInt("deleted")+1); q.put("streak",0)
            val deleted=q.optJSONArray("deletedPackages") ?: JSONArray()
            deleted.put(pkg); q.put("deletedPackages",deleted)
        }
        else { q.put("cancelled",q.optInt("cancelled")+1); q.put("streak",q.optInt("streak")+1) }
        q.put("index",i+1)
        q.put("state",if(q.optBoolean("stopRequested") || i+1 >= items.length()) "done" else if(q.optInt("streak") >= 3) "paused" else "ready")
    }
}

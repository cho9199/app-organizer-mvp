package com.cho.apporganizer

import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.Lifecycle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import com.google.android.gms.ads.*
import com.google.android.gms.ads.rewarded.*
import com.google.android.gms.ads.rewardedinterstitial.*
import com.google.android.ump.*

/** All state and SDK calls are serialized on the activity's main thread. */
internal class RewardAds(private val host: AppCompatActivity) {
    private val handler = Handler(Looper.getMainLooper())
    private val consent = UserMessagingPlatform.getConsentInformation(host)
    private var initialized = false
    private var destroyed = false
    private var loading = false
    private var showing = false
    private var generation = 0
    private var waiting: PluginCall? = null
    private var ready: Creative? = null
    private var loadedAt = 0L
    private val tag = "OrganizerAds"

    private class Creative(val normal: RewardedAd? = null, val alternate: RewardedInterstitialAd? = null)

    private fun invalidate() {
        generation++
        handler.removeCallbacksAndMessages(null)
        loading = false
        ready = null
    }

    fun close() {
        destroyed = true
        invalidate()
        waiting?.reject("AD_INTERRUPTED")
        waiting = null
    }

    fun updateConsent(call: PluginCall, settings: Boolean = false) {
        if (showing || waiting != null) return call.reject("AD_BUSY")
        invalidate()
        fun finish(error: FormError?) {
            if (destroyed) return
            val allowed = consent.canRequestAds()
            if (error != null) {
                Log.w(tag, "UMP ${error.errorCode}: ${error.message}")
                if (settings || !allowed) {
                    call.reject("CONSENT_FAILED_${error.errorCode}")
                    return
                }
            }
            Log.i(tag, "Consent updated, canRequestAds=$allowed")
            call.resolve(JSObject().put("canRequestAds", allowed).put("privacyRequired",
                consent.privacyOptionsRequirementStatus == ConsentInformation.PrivacyOptionsRequirementStatus.REQUIRED))
            if (allowed && BuildConfig.TEST_ADS) prepare()
        }
        if (settings) {
            UserMessagingPlatform.showPrivacyOptionsForm(host) { finish(it) }
        } else {
            consent.requestConsentInfoUpdate(host, ConsentRequestParameters.Builder().build(), {
                if (!destroyed) UserMessagingPlatform.loadAndShowConsentFormIfRequired(host) { finish(it) }
            }, { finish(it) })
        }
    }

    fun reward(call: PluginCall) {
        if (call.getBoolean("internal") != BuildConfig.TEST_ADS) return call.reject("AD_BUILD_MISMATCH")
        if (!BuildConfig.TEST_ADS && call.getString("customData").isNullOrBlank()) return call.reject("NONCE_REQUIRED")
        if (waiting != null || showing) return call.reject("AD_BUSY")
        if (!consent.canRequestAds()) return call.reject("CONSENT_REQUIRED")
        waiting = call
        if (SystemClock.elapsedRealtime() - loadedAt >= 50 * 60 * 1000L) ready = null
        if (ready != null) show() else prepare()
    }

    private fun fail(reason: String) {
        invalidate()
        Log.w(tag, reason)
        waiting?.reject(reason)
        waiting = null
    }

    private fun prepare() {
        if (destroyed || loading || showing || ready != null || !consent.canRequestAds()) return
        loading = true
        val ticket = ++generation
        handler.postDelayed({
            if (ticket == generation && loading) fail("AD_INIT_TIMEOUT")
        }, 15000)
        if (initialized) return load(ticket, false)
        try {
            MobileAds.initialize(host) { status ->
                handler.post {
                    if (!destroyed && ticket == generation) {
                        initialized = true
                        Log.i(tag, "Initialized: ${status.adapterStatusMap.mapValues { it.value.initializationState }}")
                        load(ticket, false)
                    }
                }
            }
        } catch (e: Exception) {
            Log.w(tag, "SDK init", e)
            fail("AD_INIT_FAILED")
        }
    }

    private fun load(ticket: Int, retry: Boolean) {
        if (ticket != generation || destroyed) return
        handler.removeCallbacksAndMessages(null)
        if (!consent.canRequestAds()) return fail("CONSENT_REQUIRED")
        val alternate = retry && BuildConfig.TEST_ADS
        Log.i(tag, "Load demo=${BuildConfig.TEST_ADS} retry=$retry alternate=$alternate")
        fun failed(reason: String) {
            if (ticket != generation) return
            handler.removeCallbacksAndMessages(null)
            if (retry) return fail(reason)
            val nextTicket = ++generation
            handler.postDelayed({ load(nextTicket, true) }, 1200)
        }
        fun error(e: LoadAdError) {
            Log.w(tag, "Load ${e.domain} ${e.code}: ${e.message}")
            failed("AD_LOAD_FAILED_${e.code}")
        }
        fun loaded(ad: Creative) {
            if (ticket != generation || destroyed) return
            invalidate()
            ready = ad
            loadedAt = SystemClock.elapsedRealtime()
            Log.i(tag, "Ad ready alternate=$alternate")
            if (waiting != null) show()
        }
        handler.postDelayed({ failed("AD_LOAD_TIMEOUT") }, 16000)
        try {
            val request = AdRequest.Builder().build()
            if (alternate) {
                RewardedInterstitialAd.load(host, BuildConfig.DEMO_ALTERNATE, request,
                    object : RewardedInterstitialAdLoadCallback() {
                        override fun onAdLoaded(ad: RewardedInterstitialAd) = loaded(Creative(alternate = ad))
                        override fun onAdFailedToLoad(e: LoadAdError) = error(e)
                    })
            } else {
                RewardedAd.load(host, BuildConfig.REWARD_UNIT, request, object : RewardedAdLoadCallback() {
                    override fun onAdLoaded(ad: RewardedAd) = loaded(Creative(normal = ad))
                    override fun onAdFailedToLoad(e: LoadAdError) = error(e)
                })
            }
        } catch (e: Exception) {
            Log.w(tag, "Load error", e)
            failed("AD_LOAD_EXCEPTION")
        }
    }

    private fun show() {
        val call = waiting ?: return
        val creative = ready ?: return
        if (!consent.canRequestAds()) return fail("CONSENT_REQUIRED")
        if (host.isFinishing || host.isDestroyed || !host.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return fail("AD_INTERRUPTED")
        ready = null
        showing = true
        var earned = false
        fun finish(reason: String? = null) {
            if (waiting !== call) return
            showing = false
            waiting = null
            Log.i(tag, "Closed earned=$earned failure=$reason")
            if (reason == null) call.resolve(JSObject().put("earned", earned))
            else call.reject(reason)
            prepare()
        }
        val callback = object : FullScreenContentCallback() {
            override fun onAdShowedFullScreenContent() { Log.i(tag, "Shown") }
            override fun onAdDismissedFullScreenContent() = finish()
            override fun onAdFailedToShowFullScreenContent(e: AdError) {
                Log.w(tag, "Show ${e.domain} ${e.code}: ${e.message}")
                finish("AD_SHOW_FAILED_${e.code}")
            }
        }
        val listener = OnUserEarnedRewardListener {
            Log.i(tag, "Reward earned")
            earned = true
        }
        try {
            if (creative.normal != null) {
                if (!BuildConfig.TEST_ADS) {
                    creative.normal.setServerSideVerificationOptions(ServerSideVerificationOptions.Builder()
                        .setCustomData(call.getString("customData")!!).build())
                }
                creative.normal.fullScreenContentCallback = callback
                creative.normal.show(host, listener)
            } else {
                val ad = requireNotNull(creative.alternate)
                ad.fullScreenContentCallback = callback
                ad.show(host, listener)
            }
        } catch (e: Exception) {
            Log.w(tag, "Show error", e)
            finish("AD_SHOW_FAILED")
        }
    }
}

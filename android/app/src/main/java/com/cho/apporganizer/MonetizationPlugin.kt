package com.cho.apporganizer

import com.getcapacitor.*
import com.getcapacitor.annotation.*
import com.google.android.gms.ads.*
import com.google.android.gms.ads.rewarded.*
import com.google.android.gms.ads.rewarded.ServerSideVerificationOptions
import com.google.android.ump.ConsentRequestParameters
import com.google.android.ump.UserMessagingPlatform
import com.google.android.gms.appset.AppSet
import com.google.android.play.core.integrity.*
import com.google.android.play.core.integrity.model.*
import com.android.billingclient.api.*
import com.android.installreferrer.api.InstallReferrerClient
import com.android.installreferrer.api.InstallReferrerStateListener

@CapacitorPlugin(name="Monetization")
class MonetizationPlugin : Plugin(), PurchasesUpdatedListener {
    private var ad: RewardedAd? = null
    private var adsReady = false
    private var billing: BillingClient? = null
    private var purchaseCall: PluginCall? = null
    private val sku = "remove_ads_lifetime"
    @PluginMethod fun installReferrer(call: PluginCall) {
        val client=InstallReferrerClient.newBuilder(context).build()
        try {
            client.startConnection(object: InstallReferrerStateListener {
                override fun onInstallReferrerSetupFinished(responseCode: Int) {
                    try {
                        if(responseCode==InstallReferrerClient.InstallReferrerResponse.OK) {
                            val ref=client.installReferrer.installReferrer
                            val code=android.net.Uri.parse("https://localhost/?"+ref).getQueryParameter("code")
                            call.resolve(JSObject().put("available",true).put("code",code?:""))
                        } else call.resolve(JSObject())
                    } catch(e: Exception) { call.resolve(JSObject()) }
                    finally { client.endConnection() }
                }
                override fun onInstallReferrerServiceDisconnected() { call.resolve(JSObject()); client.endConnection() }
            })
        } catch(e: Exception) { client.endConnection(); call.resolve(JSObject()) }
    }
    @PluginMethod fun consent(call: PluginCall) {
        activity.runOnUiThread {
            val info = UserMessagingPlatform.getConsentInformation(context)
            val params = ConsentRequestParameters.Builder().build()
            info.requestConsentInfoUpdate(activity, params, {
                UserMessagingPlatform.loadAndShowConsentFormIfRequired(activity) {
                    if (it != null) call.reject("CONSENT_FORM_FAILED", it.message)
                    else call.resolve(JSObject().put("canRequestAds", info.canRequestAds()))
                }
            }, { error -> call.reject("CONSENT_UPDATE_FAILED", error.message) })
        }
    }
    @PluginMethod fun identity(call: PluginCall) {
        AppSet.getClient(context).appSetIdInfo
            .addOnSuccessListener { call.resolve(JSObject().put("appSetId",it.id).put("scope",it.scope)) }
            .addOnFailureListener { call.reject("APPSET_UNAVAILABLE",it) }
    }
    // Classic Integrity nonce must be a server-issued, single-use request hash.
    @PluginMethod fun integrity(call: PluginCall) {
        val nonce = call.getString("nonce") ?: return call.reject("NONCE_REQUIRED")
        IntegrityManagerFactory.create(context).requestIntegrityToken(
            IntegrityTokenRequest.builder().setNonce(nonce).build())
            .addOnSuccessListener { call.resolve(JSObject().put("token",it.token())) }
            .addOnFailureListener { error ->
                val code = (error as? IntegrityServiceException)?.errorCode
                android.util.Log.w("AppIntegrity", "Token request failed, code=$code", error)
                call.reject(if (code != null) "INTEGRITY_UNAVAILABLE ($code)" else "INTEGRITY_UNAVAILABLE", error)
            }
    }
    @PluginMethod fun reward(call: PluginCall) {
        val unit = call.getString("unitId") ?: return call.reject("UNIT_REQUIRED")
        val data = call.getString("customData") ?: return call.reject("NONCE_REQUIRED")
        activity.runOnUiThread {
            val consent = UserMessagingPlatform.getConsentInformation(context)
            if (!consent.canRequestAds()) return@runOnUiThread call.reject("CONSENT_REQUIRED")
            fun loadAd() {
            RewardedAd.load(context,unit,AdRequest.Builder().build(),object: RewardedAdLoadCallback() {
                override fun onAdFailedToLoad(error: LoadAdError) {
                    ad=null
                    android.util.Log.w("RewardedAds", "Load failed: ${error.domain} ${error.code} ${error.message}")
                    call.reject("AD_LOAD_FAILED")
                }
                override fun onAdLoaded(loaded: RewardedAd) {
                    ad = loaded
                    loaded.setServerSideVerificationOptions(ServerSideVerificationOptions.Builder().setCustomData(data).build())
                    var earned = false
                    loaded.fullScreenContentCallback = object: FullScreenContentCallback() {
                        override fun onAdDismissedFullScreenContent() {
                            ad=null
                            call.resolve(JSObject().put("earned",earned))
                        }
                        override fun onAdFailedToShowFullScreenContent(error: AdError) {
                            ad=null
                            android.util.Log.w("RewardedAds", "Show failed: ${error.code} ${error.message}")
                            call.reject("AD_SHOW_FAILED")
                        }
                    }
                    loaded.show(activity) { earned = true }
                }
            })
            }
            if(adsReady) loadAd() else MobileAds.initialize(context) {
                activity.runOnUiThread { adsReady=true; loadAd() }
            }
        }
    }
    private fun connect(ok: (BillingClient)->Unit, fail: ()->Unit) {
        val b = billing ?: BillingClient.newBuilder(context).setListener(this)
            .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
            .build().also { billing=it }
        if (b.isReady) { ok(b); return }
        b.startConnection(object: BillingClientStateListener {
            override fun onBillingSetupFinished(r: BillingResult) { if(r.responseCode == BillingClient.BillingResponseCode.OK) ok(b) else fail() }
            override fun onBillingServiceDisconnected() {}
        })
    }
    @PluginMethod fun buy(call: PluginCall) {
        if(purchaseCall != null) return call.reject("PURCHASE_BUSY")
        connect({ b ->
            val accountHash = call.getString("accountHash") ?: return@connect call.reject("ACCOUNT_REQUIRED")
            val p = QueryProductDetailsParams.Product.newBuilder().setProductId(sku).setProductType(BillingClient.ProductType.INAPP).build()
            b.queryProductDetailsAsync(QueryProductDetailsParams.newBuilder().setProductList(listOf(p)).build()) { r, result ->
                val details=result.productDetailsList
                if(r.responseCode != BillingClient.BillingResponseCode.OK || details.isEmpty()) {
                    android.util.Log.w("PlayBilling", "Product $sku unavailable: ${r.responseCode} ${r.debugMessage}")
                    call.reject("PRODUCT_UNAVAILABLE")
                }
                else {
                    val params = BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(details[0]).build()
                    purchaseCall=call
                    val result=b.launchBillingFlow(activity,BillingFlowParams.newBuilder().setObfuscatedAccountId(accountHash).setProductDetailsParamsList(listOf(params)).build())
                    if(result.responseCode != BillingClient.BillingResponseCode.OK) { purchaseCall=null; call.reject("BILLING_FAILED") }
                }
            }
        }, { call.reject("BILLING_UNAVAILABLE") })
    }
    override fun onPurchasesUpdated(r: BillingResult, purchases: MutableList<Purchase>?) {
        val call=purchaseCall ?: return
        purchaseCall=null
        val p=purchases?.firstOrNull { it.products.contains(sku) && it.purchaseState == Purchase.PurchaseState.PURCHASED }
        if(r.responseCode == BillingClient.BillingResponseCode.OK && p != null)
            call.resolve(JSObject().put("purchaseToken",p.purchaseToken))
        else call.reject("PURCHASE_CANCELLED_OR_PENDING")
    }
    @PluginMethod fun restore(call: PluginCall) {
        connect({ b ->
            b.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.INAPP).build()) { r, list ->
                if(r.responseCode != BillingClient.BillingResponseCode.OK) call.reject("BILLING_FAILED")
                else {
                    val tokens=JSArray()
                    list.filter { it.products.contains(sku) && it.purchaseState == Purchase.PurchaseState.PURCHASED }.forEach { tokens.put(it.purchaseToken) }
                    call.resolve(JSObject().put("tokens",tokens))
                }
            }
        }, { call.reject("BILLING_UNAVAILABLE") })
    }
}

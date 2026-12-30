package com.cho.apporganizer

import com.getcapacitor.*
import com.getcapacitor.annotation.*
import com.google.android.gms.appset.AppSet
import com.google.android.play.core.integrity.*
import com.google.android.play.core.integrity.model.*
import com.android.billingclient.api.*
import com.android.installreferrer.api.InstallReferrerClient
import com.android.installreferrer.api.InstallReferrerStateListener

@CapacitorPlugin(name="Monetization")
class MonetizationPlugin : Plugin(), PurchasesUpdatedListener {
    private val ads by lazy { RewardAds(activity) }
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
        activity.runOnUiThread { ads.updateConsent(call) }
    }
    @PluginMethod fun privacy(call: PluginCall) {
        activity.runOnUiThread { ads.updateConsent(call, true) }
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
        activity.runOnUiThread { ads.reward(call) }
    }

    private fun billingError(r: BillingResult): String {
        android.util.Log.w("PlayBilling", "Billing ${r.responseCode}: ${r.debugMessage}")
        return when (r.responseCode) {
            BillingClient.BillingResponseCode.USER_CANCELED -> "PURCHASE_CANCELLED"
            BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED -> "PURCHASE_OWNED"
            BillingClient.BillingResponseCode.ITEM_UNAVAILABLE -> "PRODUCT_UNAVAILABLE"
            BillingClient.BillingResponseCode.NETWORK_ERROR -> "BILLING_NETWORK"
            BillingClient.BillingResponseCode.BILLING_UNAVAILABLE -> "BILLING_UNAVAILABLE"
            else -> "BILLING_FAILED_${r.responseCode}"
        }
    }

    private fun connect(call: PluginCall, ok: (BillingClient) -> Unit) {
        val b = billing ?: BillingClient.newBuilder(context).setListener(this)
            .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
            .enableAutoServiceReconnection()
            .build().also { billing = it }
        if (b.isReady) { ok(b); return }
        b.startConnection(object : BillingClientStateListener {
            override fun onBillingSetupFinished(r: BillingResult) {
                if (r.responseCode == BillingClient.BillingResponseCode.OK) ok(b)
                else call.reject(billingError(r))
            }
            override fun onBillingServiceDisconnected() {
                android.util.Log.w("PlayBilling", "Play disconnected")
            }
        })
    }

    private fun queryProduct(call: PluginCall, launch: Boolean) {
        if (purchaseCall != null) return call.reject("PURCHASE_BUSY")
        connect(call) { client ->
            val product = QueryProductDetailsParams.Product.newBuilder()
                .setProductId(sku).setProductType(BillingClient.ProductType.INAPP).build()
            val query = QueryProductDetailsParams.newBuilder().setProductList(listOf(product)).build()
            client.queryProductDetailsAsync(query) { r, result ->
                if (r.responseCode != BillingClient.BillingResponseCode.OK)
                    return@queryProductDetailsAsync call.reject(billingError(r))
                val details = result.productDetailsList.firstOrNull { it.productId == sku }
                val offer = details?.oneTimePurchaseOfferDetails
                    ?: details?.oneTimePurchaseOfferDetailsList?.firstOrNull { it.offerId == null }
                if (details == null || offer == null) {
                    val code = result.unfetchedProductList.firstOrNull { it.productId == sku }?.statusCode
                    android.util.Log.w("PlayBilling", "$sku unavailable, product status=$code")
                    return@queryProductDetailsAsync call.reject("PRODUCT_UNAVAILABLE_${code ?: -1}")
                }
                if (!launch) {
                    call.resolve(JSObject().put("price", offer.formattedPrice))
                    return@queryProductDetailsAsync
                }
                val account = call.getString("accountHash") ?: return@queryProductDetailsAsync call.reject("ACCOUNT_REQUIRED")
                if (offer.formattedPrice != call.getString("price"))
                    return@queryProductDetailsAsync call.reject("PRICE_CHANGED")
                val params = BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(details)
                offer.offerToken?.takeIf { it.isNotBlank() }?.let { params.setOfferToken(it) }
                val flow = BillingFlowParams.newBuilder().setObfuscatedAccountId(account)
                    .setProductDetailsParamsList(listOf(params.build())).build()
                activity.runOnUiThread {
                    if (purchaseCall != null) return@runOnUiThread call.reject("PURCHASE_BUSY")
                    purchaseCall = call
                    val launched = client.launchBillingFlow(activity, flow)
                    if (launched.responseCode != BillingClient.BillingResponseCode.OK && purchaseCall === call) {
                        purchaseCall = null
                        call.reject(billingError(launched))
                    }
                }
            }
        }
    }

    @PluginMethod fun product(call: PluginCall) = queryProduct(call, false)
    @PluginMethod fun buy(call: PluginCall) = queryProduct(call, true)

    override fun onPurchasesUpdated(r: BillingResult, purchases: MutableList<Purchase>?) {
        val call = purchaseCall ?: return
        purchaseCall = null
        if (r.responseCode != BillingClient.BillingResponseCode.OK) return call.reject(billingError(r))
        val purchase = purchases?.firstOrNull { it.products.contains(sku) }
        if (purchase?.purchaseState == Purchase.PurchaseState.PURCHASED)
            call.resolve(JSObject().put("purchaseToken", purchase.purchaseToken))
        else call.reject("PURCHASE_PENDING")
    }

    @PluginMethod fun restore(call: PluginCall) {
        connect(call) { client ->
            val query = QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.INAPP).build()
            client.queryPurchasesAsync(query) { r, list ->
                if (r.responseCode != BillingClient.BillingResponseCode.OK)
                    return@queryPurchasesAsync call.reject(billingError(r))
                val tokens = JSArray()
                list.filter { it.products.contains(sku) && it.purchaseState == Purchase.PurchaseState.PURCHASED }
                    .forEach { tokens.put(it.purchaseToken) }
                call.resolve(JSObject().put("tokens", tokens))
            }
        }
    }
    override fun handleOnDestroy() {
        ads.close()
        billing?.endConnection()
        super.handleOnDestroy()
    }
}

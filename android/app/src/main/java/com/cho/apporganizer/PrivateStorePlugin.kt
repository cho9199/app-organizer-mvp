package com.cho.apporganizer

import com.getcapacitor.*
import com.getcapacitor.annotation.*
import android.content.Intent
import android.util.Base64
import androidx.core.content.FileProvider
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import java.io.File

@CapacitorPlugin(name="PrivateStore")
class PrivateStorePlugin : Plugin() {
    private val prefs get() = context.getSharedPreferences("secure_session",0)
    private fun key(): SecretKey {
        val ks=KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val alias="organizer_session"
        (ks.getKey(alias,null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }
    @PluginMethod fun write(call: PluginCall) {
        val value=call.getString("value") ?: return call.reject("VALUE_REQUIRED")
        try {
            val c=Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE,key()) }
            val data=c.iv+c.doFinal(value.toByteArray(Charsets.UTF_8))
            prefs.edit().putString("value",Base64.encodeToString(data,Base64.NO_WRAP)).commit()
            call.resolve()
        } catch(e: Exception) { call.reject("STORE_FAILED",e) }
    }
    @PluginMethod fun read(call: PluginCall) {
        try {
            val encoded=prefs.getString("value",null) ?: return call.resolve(JSObject())
            val bytes=Base64.decode(encoded,Base64.NO_WRAP)
            val c=Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE,key(),GCMParameterSpec(128,bytes.copyOfRange(0,12))) }
            call.resolve(JSObject().put("value",String(c.doFinal(bytes.copyOfRange(12,bytes.size)),Charsets.UTF_8)))
        } catch(e: Exception) { call.reject("STORE_FAILED",e) }
    }
    @PluginMethod fun share(call: PluginCall) {
        val data=call.getString("png") ?: return call.reject("IMAGE_REQUIRED")
        if(data.length>3000000) return call.reject("IMAGE_TOO_LARGE")
        try {
            val dir=File(context.cacheDir,"shares").apply { mkdirs() }
            val file=File(dir,"summary.png")
            file.writeBytes(Base64.decode(data,Base64.DEFAULT))
            val uri=FileProvider.getUriForFile(context,context.packageName+".fileprovider",file)
            val intent=Intent(Intent.ACTION_SEND).setType("image/png").putExtra(Intent.EXTRA_STREAM,uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            activity.runOnUiThread { activity.startActivity(Intent.createChooser(intent,"정리 결과 공유")) }
            call.resolve()
        } catch(e: Exception) { call.reject("SHARE_FAILED",e) }
    }
    @PluginMethod fun shareText(call: PluginCall) {
        val text=call.getString("text") ?: return call.reject("TEXT_REQUIRED")
        val intent=Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT,text)
        activity.runOnUiThread { activity.startActivity(Intent.createChooser(intent,"초대 링크 보내기")) }
        call.resolve()
    }
}

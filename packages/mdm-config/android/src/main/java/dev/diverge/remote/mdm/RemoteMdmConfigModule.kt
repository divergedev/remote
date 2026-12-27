// SPDX-License-Identifier: Apache-2.0
package dev.diverge.remote.mdm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.RestrictionsManager
import android.os.Build
import android.os.Bundle
import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.KeyFactory
import java.security.Signature
import java.security.spec.X509EncodedKeySpec

private val ED25519_SPKI_PREFIX = byteArrayOf(
  0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
)

class RemoteMdmConfigModule : Module() {
  private var receiver: BroadcastReceiver? = null

  override fun definition() = ModuleDefinition {
    Name("RemoteMdmConfig")

    Events("onManagedConfigChanged")

    OnStartObserving {
      val ctx = appContext.reactContext ?: return@OnStartObserving
      if (receiver != null) {
        return@OnStartObserving
      }
      val rx = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
          if (intent?.action == Intent.ACTION_APPLICATION_RESTRICTIONS_CHANGED) {
            sendEvent(
              "onManagedConfigChanged",
              mapOf("config" to readManagedRestrictions()),
            )
          }
        }
      }
      val filter = IntentFilter(Intent.ACTION_APPLICATION_RESTRICTIONS_CHANGED)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        ctx.registerReceiver(rx, filter, Context.RECEIVER_NOT_EXPORTED)
      } else {
        @Suppress("UnspecifiedRegisterReceiverFlag")
        ctx.registerReceiver(rx, filter)
      }
      receiver = rx
    }

    OnStopObserving {
      unregisterReceiverSafely()
    }

    OnDestroy {
      unregisterReceiverSafely()
    }

    Function("getManagedConfig") {
      readManagedRestrictions()
    }

    Function("verifyEd25519Native") { pubKeyBase64Url: String, messageBase64: String, signatureBase64Url: String ->
      verifyEd25519(pubKeyBase64Url, messageBase64, signatureBase64Url)
    }
  }

  private fun unregisterReceiverSafely() {
    val rx = receiver ?: return
    receiver = null
    try {
      appContext.reactContext?.unregisterReceiver(rx)
    } catch (_: IllegalArgumentException) {
      // Already unregistered.
    }
  }

  private fun readManagedRestrictions(): Map<String, Any?>? {
    val ctx = appContext.reactContext ?: return null
    val rm = ctx.getSystemService(Context.RESTRICTIONS_SERVICE) as? RestrictionsManager ?: return null
    val bundle = rm.applicationRestrictions ?: return null
    if (bundle.isEmpty) {
      return null
    }
    return bundleToMap(bundle)
  }

  private fun bundleToMap(bundle: Bundle): Map<String, Any?> {
    val out = mutableMapOf<String, Any?>()
    for (key in bundle.keySet()) {
      @Suppress("DEPRECATION")
      val value = bundle.get(key)
      out[key] = when (value) {
        null -> null
        is Boolean, is Int, is Long, is Double, is Float, is String -> value
        is Array<*> -> value.filterIsInstance<String>()
        is Bundle -> bundleToMap(value)
        else -> value.toString()
      }
    }
    return out
  }

  private fun decodeBase64Url(raw: String): ByteArray? {
    return try {
      val trimmed = raw.trim()
      if (trimmed.isEmpty() || trimmed.length % 4 == 1) {
        return null
      }
      Base64.decode(trimmed, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    } catch (_: IllegalArgumentException) {
      null
    }
  }

  private fun verifyEd25519(
    pubKeyBase64Url: String,
    messageBase64: String,
    signatureBase64Url: String,
  ): Boolean {
    val pubRaw = decodeBase64Url(pubKeyBase64Url) ?: return false
    val sigRaw = decodeBase64Url(signatureBase64Url) ?: return false
    if (pubRaw.size != 32 || sigRaw.size != 64) {
      return false
    }
    val msgBytes = try {
      Base64.decode(messageBase64, Base64.DEFAULT)
    } catch (_: IllegalArgumentException) {
      return false
    }
    return try {
      val spki = ByteArray(ED25519_SPKI_PREFIX.size + pubRaw.size)
      System.arraycopy(ED25519_SPKI_PREFIX, 0, spki, 0, ED25519_SPKI_PREFIX.size)
      System.arraycopy(pubRaw, 0, spki, ED25519_SPKI_PREFIX.size, pubRaw.size)
      val keyFactory = KeyFactory.getInstance("Ed25519")
      val publicKey = keyFactory.generatePublic(X509EncodedKeySpec(spki))
      val verifier = Signature.getInstance("Ed25519")
      verifier.initVerify(publicKey)
      verifier.update(msgBytes)
      verifier.verify(sigRaw)
    } catch (_: Exception) {
      false
    }
  }
}

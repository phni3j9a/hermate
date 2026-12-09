package __APP_PACKAGE__.push

import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class HermatePushNativeModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private val store = HermatePushStore(context)
  override fun getName() = "HermatePushNative"

  private fun update(promise: Promise, action: () -> Unit) {
    try {
      action()
      promise.resolve(null)
    } catch (_: Exception) {
      promise.reject("E_PUSH_CONFIG", "Unable to update push configuration")
    }
  }

  @ReactMethod
  fun setConfig(previewKeyB64: String, installId: String, previewEnabled: Boolean, promise: Promise) =
    update(promise) { store.set(previewKeyB64, installId, previewEnabled) }

  @ReactMethod
  fun setPreviewEnabled(enabled: Boolean, promise: Promise) = update(promise) { store.setEnabled(enabled) }

  @ReactMethod
  fun clearConfig(promise: Promise) = update(promise) { store.clear() }
}

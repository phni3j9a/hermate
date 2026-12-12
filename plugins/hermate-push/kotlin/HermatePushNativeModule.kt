package __APP_PACKAGE__.push

import android.os.Build
import android.view.WindowManager.LayoutParams.FLAG_SECURE
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray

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
  fun setMutedProfiles(installId: String, profiles: ReadableArray, promise: Promise) = update(promise) {
    store.setMuted(installId, List(profiles.size()) { requireNotNull(profiles.getString(it)) })
  }

  @ReactMethod
  fun clearMutedProfiles(promise: Promise) = update(promise) { store.clearMuted() }

  // On Android 13+ protect Recents without disabling intentional screenshots.
  @ReactMethod
  fun protectRecents(enabled: Boolean, promise: Promise) {
    reactApplicationContext.runOnUiQueueThread {
      try {
        val activity = requireNotNull(reactApplicationContext.currentActivity)
        if (Build.VERSION.SDK_INT >= 33) activity.setRecentsScreenshotEnabled(!enabled)
        else if (enabled) activity.window.addFlags(FLAG_SECURE)
        else activity.window.clearFlags(FLAG_SECURE)
        promise.resolve(null)
      } catch (_: Exception) {
        promise.reject("E_RECENTS", "Unable to update Recents protection")
      }
    }
  }

  @ReactMethod
  fun clearConfig(promise: Promise) = update(promise) { store.clear() }
}

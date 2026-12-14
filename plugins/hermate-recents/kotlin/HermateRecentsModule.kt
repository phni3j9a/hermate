package __APP_PACKAGE__.recents

import android.os.Build
import android.view.WindowManager.LayoutParams.FLAG_SECURE
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

class HermateRecentsPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(HermateRecentsModule(reactContext))
  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

class HermateRecentsModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "HermateRecents"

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
}

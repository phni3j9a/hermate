package __APP_PACKAGE__.browser

import android.graphics.Bitmap
import android.os.SystemClock
import android.view.Choreographer
import android.view.InputDevice
import android.view.MotionEvent
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewDatabase
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.websocket.WebSocketModule
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.ViewManager
import com.reactnativecommunity.webview.RNCWebChromeClient
import com.reactnativecommunity.webview.RNCWebViewWrapper

class HermateBrowserPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(HermateBrowserModule(reactContext))
  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

class HermateBrowserModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private companion object {
    // RN constructs legacy ReactPackage modules before JS can open the first Gateway WebSocket.
    init {
      WebSocketModule.setCustomClientBuilder { builder ->
        builder.addInterceptor { chain ->
          chain.proceed(chain.request().newBuilder().removeHeader("Cookie").build())
        }
      }
    }
  }

  override fun getName() = "HermateBrowser"

  @ReactMethod
  fun showKeyboard(viewTag: Int) {
    reactApplicationContext.runOnUiQueueThread {
      val wrapper = try {
        val manager = UIManagerHelper.getUIManagerForReactTag(reactApplicationContext, viewTag)
        manager?.resolveView(viewTag) as? RNCWebViewWrapper
      } catch (_: Exception) { null } ?: return@runOnUiQueueThread
      val view = wrapper.webView
      if (!view.isAttachedToWindow) return@runOnUiQueueThread
      // Wait for WebView's input connection. Never steal focus from a different field.
      view.post {
        val window = reactApplicationContext.currentActivity?.window ?: return@post
        if (wrapper.id != viewTag || view.parent !== wrapper || view.rootView !== window.decorView ||
          !view.isAttachedToWindow || !view.isShown || !view.isFocused || !view.hasWindowFocus()) return@post
        WindowCompat.getInsetsController(window, view).show(WindowInsetsCompat.Type.ime())
      }
    }
  }

  @ReactMethod
  fun clearData(promise: Promise) {
    reactApplicationContext.runOnUiQueueThread {
      try {
        // WebView's HTTP cache is shared across all instances, unlike the tab lifecycle.
        val temporary = WebView(reactApplicationContext)
        try {
          temporary.clearCache(true)
        } finally {
          temporary.destroy()
        }
        WebStorage.getInstance().deleteAllData()
        WebViewDatabase.getInstance(reactApplicationContext).apply {
          clearHttpAuthUsernamePassword()
          @Suppress("DEPRECATION")
          clearFormData()
        }
        val cookies = CookieManager.getInstance()
        cookies.removeAllCookies {
          try {
            cookies.flush()
            promise.resolve(null)
          } catch (_: Exception) {
            promise.reject("E_BROWSER_CLEAR", "Unable to flush cookies")
          }
        }
      } catch (_: Exception) {
        promise.reject("E_BROWSER_CLEAR", "Unable to clear browser data")
      }
    }
  }

  @ReactMethod
  fun tap(viewTag: Int, xRatio: Double, yRatio: Double, promise: Promise) {
    reactApplicationContext.runOnUiQueueThread {
      var dispatchStarted = false
      try {
        require(xRatio.isFinite() && xRatio in 0.0..1.0 && yRatio.isFinite() && yRatio in 0.0..1.0)
        val manager = UIManagerHelper.getUIManagerForReactTag(reactApplicationContext, viewTag)
        val wrapper = requireNotNull(manager?.resolveView(viewTag) as? RNCWebViewWrapper)
        val view = wrapper.webView
        require(view.isAttachedToWindow && view.isShown && view.width > 0 && view.height > 0)
        val finger = MotionEvent.PointerProperties().apply {
          id = 0
          toolType = MotionEvent.TOOL_TYPE_FINGER
        }
        val point = MotionEvent.PointerCoords().apply {
          x = (view.width * xRatio).toFloat().coerceIn(0f, view.width - 1f)
          y = (view.height * yRatio).toFloat().coerceIn(0f, view.height - 1f)
          pressure = 1f
          size = 1f
        }
        val downTime = SystemClock.uptimeMillis()
        fun dispatch(action: Int, time: Long) {
          val event = MotionEvent.obtain(downTime, time, action, 1, arrayOf(finger), arrayOf(point),
            0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_TOUCHSCREEN, 0)
          try {
            dispatchStarted = true
            view.dispatchTouchEvent(event)
          } finally {
            event.recycle()
          }
        }
        dispatch(MotionEvent.ACTION_DOWN, downTime)
        dispatch(MotionEvent.ACTION_UP, SystemClock.uptimeMillis())
        promise.resolve(null)
      } catch (_: Exception) {
        // Only retry in JavaScript if even ACTION_DOWN could not have reached the page.
        if (dispatchStarted) promise.reject("E_BROWSER_TAP", "Unable to complete browser tap")
        else promise.reject("E_BROWSER_TAP_UNAVAILABLE", "Browser tap unavailable")
      }
    }
  }

  @ReactMethod
  fun harden(viewTag: Int, promise: Promise) {
    fun attempt(remaining: Int) {
      // Fabric can deliver onLayout before the wrapper is resolvable.
      val wrapper = try {
        val manager = UIManagerHelper.getUIManagerForReactTag(reactApplicationContext, viewTag)
        manager?.resolveView(viewTag) as? RNCWebViewWrapper
      } catch (_: Exception) { null }
      if (wrapper == null) {
        if (remaining > 0) Choreographer.getInstance().postFrameCallback { attempt(remaining - 1) }
        else promise.reject("E_BROWSER_HARDEN", "Unable to resolve browser view")
        return
      }
      try {
        val view = wrapper.webView
        view.setDownloadListener { _, _, _, _, _ ->
          view.stopLoading()
          reactApplicationContext.emitDeviceEvent("HermateBrowserDownloadBlocked", Arguments.createMap().apply {
            putInt("viewTag", viewTag)
          })
        }
        view.webChromeClient?.onHideCustomView()
        // RNCWebView's setter also installs its progress filter.
        view.webChromeClient = object : RNCWebChromeClient(view) {
          override fun getDefaultVideoPoster(): Bitmap = Bitmap.createBitmap(50, 50, Bitmap.Config.ARGB_8888)
          override fun onPermissionRequest(request: PermissionRequest) = request.deny()
          override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) =
            callback.invoke(origin, false, false)
        }.apply {
          setAllowsProtectedMedia(false)
          setHasOnOpenWindowEvent(false)
        }
        promise.resolve(null)
      } catch (_: Exception) {
        promise.reject("E_BROWSER_HARDEN", "Unable to secure browser view")
      }
    }
    reactApplicationContext.runOnUiQueueThread { attempt(120) }
  }
}

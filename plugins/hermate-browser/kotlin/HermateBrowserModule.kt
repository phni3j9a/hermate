package __APP_PACKAGE__.browser

import android.graphics.Bitmap
import android.view.Choreographer
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewDatabase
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
        view.setDownloadListener { url, _, _, _, _ ->
          view.stopLoading()
          reactApplicationContext.emitDeviceEvent("HermateBrowserDownloadBlocked", Arguments.createMap().apply {
            putInt("viewTag", viewTag)
            putString("url", url)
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

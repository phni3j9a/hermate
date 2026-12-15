package __APP_PACKAGE__.auth

import android.text.TextUtils
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.ViewManager
import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URI
import java.net.URLDecoder
import java.util.Timer
import java.util.UUID
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.SynchronousQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import kotlin.concurrent.schedule
import kotlin.concurrent.thread

class HermateAuthPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(HermateLoopbackAuthModule(reactContext))
  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

class HermateLoopbackAuthModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "HermateLoopbackAuth"

  private class Session(var starting: Promise?) {
    val id = UUID.randomUUID().toString()
    val timer = Timer(true)
    var server: ServerSocket? = null
    val workers = ThreadPoolExecutor(4, 4, 0L, TimeUnit.MILLISECONDS, SynchronousQueue<Runnable>())
    val peers = mutableSetOf<Socket>()
    var waiter: Promise? = null
    var result: WritableMap? = null
    var error: String? = null
    val done get() = result != null || error != null
  }

  private var current: Session? = null
  private val lingering = mutableSetOf<Session>()
  private var invalidated = false

  @ReactMethod
  @Synchronized
  fun start(path: String, timeoutMs: Double, completeUrl: String, expectedState: String?, promise: Promise) {
    current?.let { finish(it, "E_CANCELLED") }
    current = null
    val url = runCatching { URI(completeUrl) }.getOrNull()
    if (invalidated || !path.startsWith('/') || url?.scheme != "hermate" ||
        !timeoutMs.isFinite() || timeoutMs.toLong() !in 1..Int.MAX_VALUE.toLong()) {
      promise.reject("E_LOOPBACK", "Invalid loopback options")
      return
    }
    val session = Session(promise)
    current = session
    session.timer.schedule(timeoutMs.toLong()) { finish(session, "E_TIMEOUT") }
    thread(name = "HermateLoopbackAuth") {
      try {
        val server = synchronized(this) {
          if (session.done) return@thread
          val socket = ServerSocket()
          session.server = socket
          socket.bind(InetSocketAddress(InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1)), 0), 4)
          promise.resolve(Arguments.createMap().apply {
            putString("id", session.id)
            putInt("port", socket.localPort)
          })
          session.starting = null
          socket
        }
        while (!server.isClosed) {
          val peer = server.accept()
          // A speculative Chrome connection can sit idle while the real GET arrives.
          synchronized(this) {
            session.peers.add(peer)
            try {
              session.workers.execute {
                try {
                  receive(session, peer, path, url.toASCIIString(), expectedState)
                } finally {
                  runCatching { peer.close() }
                  synchronized(this) { session.peers.remove(peer) }
                }
              }
            } catch (_: RejectedExecutionException) {
              session.peers.remove(peer)
              runCatching { peer.close() }
            }
          }
        }
      } catch (_: Exception) {
        finish(session, "E_LOOPBACK")
      }
    }
  }

  @ReactMethod
  @Synchronized
  fun awaitCallback(id: String, promise: Promise) {
    val session = current
    if (session == null || session.id != id || session.waiter != null) {
      promise.reject("E_LOOPBACK", "Unknown or already awaited session")
      return
    }
    session.waiter = promise
    if (session.done) deliver(session)
  }

  @ReactMethod
  @Synchronized
  fun cancel(id: String, promise: Promise) {
    current?.takeIf { it.id == id }?.let {
      finish(it, "E_CANCELLED")
      current = null
    }
    promise.resolve(null)
  }

  @Synchronized
  override fun invalidate() {
    invalidated = true
    current?.let { finish(it, "E_CANCELLED") }
    current = null
    lingering.toList().forEach { close(it) }
    super.invalidate()
  }

  @Synchronized
  private fun finish(session: Session, error: String? = null, result: WritableMap? = null) {
    if (session.done) return
    session.error = error
    session.result = result
    if (result != null) {
      // Custom Tabs may retry after JS has already cancelled the completed listener.
      lingering.add(session)
      session.timer.schedule(5000L) { close(session) }
    } else close(session)
    session.starting?.reject(error ?: "E_LOOPBACK", "Unable to start loopback receiver")
    session.starting = null
    deliver(session)
  }

  @Synchronized
  private fun close(session: Session) {
    lingering.remove(session)
    session.timer.cancel()
    runCatching { session.server?.close() }
    session.workers.shutdownNow()
    session.peers.forEach { runCatching { it.close() } }
  }

  private fun deliver(session: Session) {
    val waiter = session.waiter ?: return // Callback can beat the JS awaitCallback call.
    current = null
    val error = session.error
    if (error != null) waiter.reject(error, "Loopback receiver stopped")
    else waiter.resolve(session.result)
  }

  private fun readRequestLine(peer: Socket): String? {
    peer.soTimeout = 5000
    val input = peer.getInputStream().buffered()
    val head = StringBuilder()
    while (!head.endsWith("\r\n\r\n")) {
      if (head.length >= 8192) return null
      val byte = input.read()
      if (byte < 0) return null
      head.append(byte.toChar())
    }
    return head.toString().substringBefore("\r\n")
  }

  private fun receive(session: Session, peer: Socket, path: String, completeUrl: String, expectedState: String?) {
    val line = try {
      readRequestLine(peer) ?: return
    } catch (_: IOException) {
      // A browser may abandon a speculative connection before sending its GET.
      return
    }
    val parts = line.split(' ')
    if (parts.size != 3 || !parts[2].startsWith("HTTP/")) return
    val target = parts[1]
    if (parts[0] != "GET" || target.substringBefore('?') != path) {
      val status = if (parts[0] != "GET") "405 Method Not Allowed\r\nAllow: GET" else "404 Not Found"
      return respond(peer, status)
    }
    val query = mutableMapOf<String, String>()
    try {
      for (pair in target.substringAfter('?', "").split('&')) {
        val key = URLDecoder.decode(pair.substringBefore('='), "UTF-8")
        query.putIfAbsent(key, URLDecoder.decode(pair.substringAfter('=', ""), "UTF-8"))
      }
    } catch (_: IllegalArgumentException) {
      return respond(peer, "400 Bad Request")
    }
    if (expectedState != null && query["state"] != expectedState) {
      return respond(peer, "400 Bad Request", "Invalid state")
    }
    finish(session, result = Arguments.createMap().apply {
      putString("code", query["code"])
      putString("state", query["state"])
      putString("error", query["error"])
      putString("errorDescription", query["error_description"])
    })
    val body = "自動で戻らない場合は、こちらをタップしてください。<a href=\"${TextUtils.htmlEncode(completeUrl)}\">Hermate に戻る</a>"
    respond(peer, "302 Found\r\nLocation: $completeUrl", body)
  }

  private fun respond(peer: Socket, status: String, body: String = "") {
    val headers = "HTTP/1.1 $status\r\nCache-Control: no-store\r\nConnection: close\r\n" +
      "Content-Type: text/html; charset=utf-8\r\nContent-Length: ${body.toByteArray().size}\r\n\r\n"
    try {
      val output = peer.getOutputStream()
      output.write((headers + body).toByteArray())
      output.flush()
      runCatching { peer.shutdownOutput() }
    } catch (_: IOException) {
      // A disconnected peer neither cancels the listener nor invalidates a parsed callback.
    }
  }
}

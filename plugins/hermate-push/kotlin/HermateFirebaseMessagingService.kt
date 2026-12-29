package __APP_PACKAGE__.push

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.util.Base64
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService
import java.util.concurrent.atomic.AtomicInteger
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject

class HermateFirebaseMessagingService : ExpoFirebaseMessagingService() {
  private companion object {
    val sequence = AtomicInteger(System.currentTimeMillis().toInt())
    val urgentKinds = setOf("approval", "clarify", "input", "sudo", "secret", "test")
    val kindPattern = Regex("[a-z_]{1,32}")
    val profilePattern = Regex("[a-z0-9][a-z0-9_-]{0,63}")
    val idPattern = Regex("[A-Za-z0-9._:-]{1,256}")
  }

  private fun decrypt(data: Map<String, String>, config: HermatePushStore.Config): JSONObject? {
    val sealed = data["sealed_data"]?.takeIf { it.isNotEmpty() } ?: return null
    return try {
      val bytes = Base64.decode(sealed, Base64.DEFAULT)
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(config.key, "AES"), GCMParameterSpec(128, bytes, 0, 12))
      cipher.updateAAD("hermes-preview-v1:${config.installId}".toByteArray(Charsets.UTF_8))
      JSONObject(String(cipher.doFinal(bytes, 12, bytes.size - 12), Charsets.UTF_8))
    } catch (_: Exception) { null }
  }

  private fun JSONObject?.text(key: String) = this?.optString(key)?.takeIf { !isNull(key) && it.isNotEmpty() }

  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    val data = remoteMessage.data
    if (data["hermate_v"] != "1") return super.onMessageReceived(remoteMessage)
    if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return

    val store = HermatePushStore(this)
    val config = store.config()?.takeIf { data["install_id"] == it.installId }
    val message = config?.let { decrypt(data, it) }
    val hermes = message?.optJSONObject("hermes")
    val kind = hermes.text("kind")?.takeIf(kindPattern::matches) ?: data["kind"]?.takeIf(kindPattern::matches)
    val urgent = kind in urgentKinds
    val profile = hermes.text("profile")?.takeIf(profilePattern::matches)
    if (!urgent && config != null && profile != null && profile in store.muted(config.installId)) return

    val preview = message?.takeIf { profile != null && store.previewEnabled() }
    val title = preview.text("title") ?: "Hermate"
    val body = preview.text("body") ?: if (kind == "test") "テスト通知が届きました" else "新しい動きがあります"
    val uri = Uri.Builder().scheme("hermate").authority("push-open").apply {
      data["install_id"]?.takeIf { it.matches(Regex("[a-f0-9]{64}")) }?.let { appendQueryParameter("install_id", it) }
      kind?.let { appendQueryParameter("kind", it) }
      profile?.let { appendQueryParameter("profile", it) }
      (hermes.text("session_id")?.takeIf(idPattern::matches) ?: data["session_id"]?.takeIf(idPattern::matches))
        ?.let { appendQueryParameter("session_id", it) }
      hermes.text("request_id")?.takeIf(idPattern::matches)?.let { appendQueryParameter("request_id", it) }
    }.build()
    val intent = Intent(Intent.ACTION_VIEW, uri).apply {
      component = packageManager.getLaunchIntentForPackage(packageName)?.component ?: ComponentName(packageName, "$packageName.MainActivity")
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
    }
    val code = sequence.incrementAndGet()
    val tap = PendingIntent.getActivity(this, code, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val channel = if (urgent) "hermate_urgent" else "hermate_default"
    if (Build.VERSION.SDK_INT >= 26) {
      getSystemService(NotificationManager::class.java).createNotificationChannels(listOf(
        NotificationChannel("hermate_default", "お知らせ", NotificationManager.IMPORTANCE_DEFAULT),
        NotificationChannel("hermate_urgent", "承認・質問", NotificationManager.IMPORTANCE_HIGH)
      ))
    }
    val icon = resources.getIdentifier("notification_icon", "drawable", packageName)
    val notification = NotificationCompat.Builder(this, channel).setSmallIcon(if (icon == 0) applicationInfo.icon else icon)
      .setColor(0xFF0184BC.toInt())
      .setContentTitle(title).setContentText(body).setSubText(preview.text("subtitle"))
      .setStyle(NotificationCompat.BigTextStyle().bigText(body)).setContentIntent(tap).setAutoCancel(true)
      .setPriority(if (urgent) NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT).build()
    try {
      NotificationManagerCompat.from(this).notify(data["event_id"]?.takeIf { it.isNotEmpty() }?.hashCode() ?: code, notification)
    } catch (_: SecurityException) { /* Permission may have been revoked. */ }
  }
}

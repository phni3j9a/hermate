package __APP_PACKAGE__.push

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONArray

internal class HermatePushStore(context: Context) {
  private val prefs = context.getSharedPreferences("hermate_push", Context.MODE_PRIVATE)
  private val alias = "hermate_push_master"
  private val algorithm = "AES/GCM/NoPadding"
  data class Config(val key: ByteArray, val installId: String)

  private fun key() = KeyStore.getInstance("AndroidKeyStore").run {
    load(null)
    getKey(alias, null) as SecretKey?
  }

  fun set(keyB64: String, installId: String, enabled: Boolean) {
    require(Regex("[A-Za-z0-9+/]{43}=?").matches(keyB64) && Base64.decode(keyB64, Base64.DEFAULT).size == 32)
    require(Regex("[0-9a-f]{64}").matches(installId))
    val master = key() ?: KeyGenerator.getInstance("AES", "AndroidKeyStore").run {
      init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256).build())
      generateKey()
    }
    val cipher = Cipher.getInstance(algorithm)
    cipher.init(Cipher.ENCRYPT_MODE, master)
    val encrypted = cipher.doFinal(JSONArray().put(keyB64).put(installId).toString().toByteArray(Charsets.UTF_8))
    check(prefs.edit().putString("config", Base64.encodeToString(cipher.iv + encrypted, Base64.NO_WRAP))
      .putBoolean("previewEnabled", enabled).commit())
  }

  fun enabledConfig(): Config? {
    return try {
      if (!prefs.getBoolean("previewEnabled", true)) return null
      val bytes = Base64.decode(prefs.getString("config", null) ?: return null, Base64.DEFAULT)
      val cipher = Cipher.getInstance(algorithm)
      cipher.init(Cipher.DECRYPT_MODE, key() ?: return null, GCMParameterSpec(128, bytes, 0, 12))
      val pair = JSONArray(String(cipher.doFinal(bytes, 12, bytes.size - 12), Charsets.UTF_8))
      Config(Base64.decode(pair.getString(0), Base64.DEFAULT), pair.getString(1))
    } catch (_: Exception) { null }
  }

  fun setEnabled(enabled: Boolean) = check(prefs.edit().putBoolean("previewEnabled", enabled).commit())
  fun clear() = check(prefs.edit().clear().commit())
}

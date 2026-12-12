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

  private val installPattern = Regex("[0-9a-f]{64}")
  private val profilePattern = Regex("[a-z0-9][a-z0-9_-]{0,63}")

  private fun encrypt(value: JSONArray): String {
    val master = key() ?: KeyGenerator.getInstance("AES", "AndroidKeyStore").run {
      init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256).build())
      generateKey()
    }
    val cipher = Cipher.getInstance(algorithm)
    cipher.init(Cipher.ENCRYPT_MODE, master)
    val encrypted = cipher.doFinal(value.toString().toByteArray(Charsets.UTF_8))
    return Base64.encodeToString(cipher.iv + encrypted, Base64.NO_WRAP)
  }

  private fun <T> decrypt(name: String, read: (JSONArray) -> T): T? {
    return try {
      val bytes = Base64.decode(prefs.getString(name, null) ?: return null, Base64.DEFAULT)
      val cipher = Cipher.getInstance(algorithm)
      cipher.init(Cipher.DECRYPT_MODE, key() ?: return null, GCMParameterSpec(128, bytes, 0, 12))
      read(JSONArray(String(cipher.doFinal(bytes, 12, bytes.size - 12), Charsets.UTF_8)))
    } catch (_: Exception) { null }
  }

  fun set(keyB64: String, installId: String, enabled: Boolean) {
    require(Regex("[A-Za-z0-9+/]{43}=?").matches(keyB64) && Base64.decode(keyB64, Base64.DEFAULT).size == 32)
    require(installPattern.matches(installId))
    check(prefs.edit().putString("config", encrypt(JSONArray().put(keyB64).put(installId)))
      .putBoolean("previewEnabled", enabled).commit())
  }

  fun config(): Config? = decrypt("config") { pair ->
    Config(Base64.decode(pair.getString(0), Base64.DEFAULT), pair.getString(1))
  }

  fun setMuted(installId: String, profiles: List<String>) {
    require(installPattern.matches(installId) && profiles.size <= 512 && profiles.all(profilePattern::matches))
    check(prefs.edit().putString("muted", encrypt(JSONArray().put(installId).put(JSONArray(profiles)))).commit())
  }

  fun muted(installId: String): Set<String> = decrypt("muted") { pair ->
    if (pair.getString(0) != installId) emptySet<String>()
    else pair.getJSONArray(1).run { (0 until length()).mapTo(mutableSetOf()) { getString(it) } }
  } ?: emptySet()

  fun clearMuted() = check(prefs.edit().remove("muted").commit())
  // set() always writes it: absent means cleared (or mid-clear), so never show a preview then
  fun previewEnabled() = prefs.getBoolean("previewEnabled", false)
  fun setEnabled(enabled: Boolean) = check(prefs.edit().putBoolean("previewEnabled", enabled).commit())
  fun clear() = check(prefs.edit().clear().commit())
}

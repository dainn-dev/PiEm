package dev.piem.desktop

import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import org.json.JSONObject

/**
 * PiEm (sửa tay, không phải file sinh tự động — giữ lại khi chạy lại `tauri android init`).
 *
 * - Hướng màn hình: dọc cho thư viện và các màn thường; chỉ màn đàn xin xoay ngang (`setPianoLandscape`).
 * - Nằm ngang: toàn màn hình kiểu immersive — ẩn thanh trạng thái + thanh điều hướng, vuốt từ mép để hiện tạm
 *   (BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE). Đàn 3D cần càng nhiều chiều cao càng tốt. Dọc: hiện lại các thanh.
 * - WebView vẽ tràn viền (edge-to-edge, bắt buộc từ targetSdk 35) và có thể báo env(safe-area-inset-*) = 0, nên
 *   activity báo vùng bị che (thanh hệ thống đang hiện + tai thỏ/camera) cho trang web theo px CSS:
 *   `window.PiEmNative.safeAreaInsets()` (JSON) và `window.__piemInsets` + sự kiện `piem-insets` khi đổi.
 *   Web đọc trong web/src/platform/safeArea.ts → biến CSS --native-safe-*.
 * - textZoom = 100: bố cục dùng chiều cao cố định cho nút/thanh; cỡ chữ hệ thống lớn làm chữ tràn khỏi nút.
 * - Cập nhật trong app (web/src/platform/updater.ts tìm APK mới trên GitHub Releases):
 *   `PiEmNative.downloadUpdate(url, sha256)` tải về cache/updates/ (báo tiến độ qua sự kiện `piem-update`), kiểm
 *   SHA-256 (GitHub công bố cho từng file) + tên gói + chữ ký trùng bản đang cài; `PiEmNative.installUpdate()` mở
 *   trình cài đặt hệ thống (lần đầu: trang cho phép "cài ứng dụng không rõ nguồn" cho PiEm).
 * - Lưu tệp do trang web tạo (`PiEmNative.saveFile`, xem web/src/platform/saveFile.ts): WebView bỏ qua link tải `blob:`.
 */
class MainActivity : TauriActivity() {
  private var webView: WebView? = null

  @Volatile
  private var insetsJson = """{"top":0,"right":0,"bottom":0,"left":0}"""

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    applySystemBars()
  }

  override fun onWebViewCreate(webView: WebView) {
    this.webView = webView
    webView.settings.textZoom = 100
    webView.addJavascriptInterface(Bridge(), "PiEmNative")
    ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
      publishInsets(view, insets)
      // Giữ xử lý mặc định của WebView (Chromium tự tính env(safe-area-inset-*) ở bản mới).
      ViewCompat.onApplyWindowInsets(view, insets)
    }
    ViewCompat.requestApplyInsets(webView)
  }

  override fun onResume() {
    super.onResume()
    applySystemBars()
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    // Hộp thoại hệ thống (chọn file…) đóng lại có thể làm hiện các thanh → ẩn lại.
    if (hasFocus) applySystemBars()
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    applySystemBars()
  }

  /** Nằm ngang → immersive (ẩn thanh, vuốt để hiện tạm); dọc → hiện thanh như thường. */
  private fun applySystemBars() {
    val controller = WindowCompat.getInsetsController(window, window.decorView)
    controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    val landscape = resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
    if (landscape) controller.hide(WindowInsetsCompat.Type.systemBars())
    else controller.show(WindowInsetsCompat.Type.systemBars())
    webView?.let { wv ->
      ViewCompat.requestApplyInsets(wv)
      // Dự phòng khi view cha đã "tiêu" insets trước khi tới WebView: đọc insets của cả cửa sổ.
      wv.post { ViewCompat.getRootWindowInsets(wv)?.let { publishInsets(wv, it) } }
    }
  }

  /** Vùng bị che (thanh hệ thống đang hiện + tai thỏ) → px CSS (dp) → báo cho trang web. */
  private fun publishInsets(view: android.view.View, insets: WindowInsetsCompat) {
    val bars = insets.getInsets(
      WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
    )
    val density = view.resources.displayMetrics.density.takeIf { it > 0f } ?: 1f
    fun dp(px: Int) = Math.round(px / density)
    val json = """{"top":${dp(bars.top)},"right":${dp(bars.right)},"bottom":${dp(bars.bottom)},"left":${dp(bars.left)}}"""
    if (json == insetsJson) return
    insetsJson = json
    (view as? WebView)?.evaluateJavascript(
      "window.__piemInsets=$json;window.dispatchEvent(new Event('piem-insets'));",
      null,
    )
  }

  // ── Cập nhật trong app ──

  @Volatile
  private var downloading = false

  private fun updateFile() = File(File(cacheDir, "updates"), "PiEm-update.apk")

  /** Báo trang web: {state: 'progress'|'done'|'error', downloaded?, total?, message?}. */
  private fun emitUpdate(detail: JSONObject) {
    val wv = webView ?: return
    wv.post {
      wv.evaluateJavascript("window.dispatchEvent(new CustomEvent('piem-update',{detail:$detail}));", null)
    }
  }

  private fun download(url: String, sha256: String) {
    val file = updateFile()
    file.parentFile?.mkdirs()
    file.delete()
    val part = File(file.parentFile, file.name + ".part")
    val digest = MessageDigest.getInstance("SHA-256")
    var conn: HttpURLConnection? = null
    try {
      conn = (URL(url).openConnection() as HttpURLConnection).apply {
        connectTimeout = 20_000
        readTimeout = 30_000
        instanceFollowRedirects = true // github.com → objects.githubusercontent.com (cùng https)
      }
      if (conn.responseCode !in 200..299) throw IOException("máy chủ trả HTTP ${conn.responseCode}")
      val total = conn.contentLengthLong.takeIf { it > 0 }
      var done = 0L
      var lastEmit = 0L
      conn.inputStream.use { input ->
        part.outputStream().use { out ->
          val buf = ByteArray(64 * 1024)
          while (true) {
            val n = input.read(buf)
            if (n < 0) break
            out.write(buf, 0, n)
            digest.update(buf, 0, n)
            done += n
            val now = System.currentTimeMillis()
            if (now - lastEmit > 200) {
              lastEmit = now
              emitUpdate(
                JSONObject().put("state", "progress").put("downloaded", done).put("total", total ?: JSONObject.NULL),
              )
            }
          }
        }
      }
      val hex = digest.digest().joinToString("") { "%02x".format(it) }
      if (sha256.isNotEmpty() && !hex.equals(sha256, ignoreCase = true)) {
        throw IOException("file tải về bị hỏng (SHA-256 không khớp)")
      }
      checkApk(part)
      if (!part.renameTo(file)) throw IOException("không lưu được file cập nhật")
      emitUpdate(JSONObject().put("state", "done").put("downloaded", done))
    } catch (e: Exception) {
      part.delete()
      emitUpdate(JSONObject().put("state", "error").put("message", e.message ?: e.toString()))
    } finally {
      conn?.disconnect()
      downloading = false
    }
  }

  /** APK phải cùng tên gói và cùng chữ ký với bản đang cài (Android cũng chặn, nhưng báo sớm và rõ hơn). */
  private fun checkApk(apk: File) {
    val flags =
      if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES
      else @Suppress("DEPRECATION") PackageManager.GET_SIGNATURES
    val pm = packageManager
    val archive = pm.getPackageArchiveInfo(apk.path, flags) ?: throw IOException("file tải về không phải APK hợp lệ")
    if (archive.packageName != packageName) throw IOException("APK không phải của PiEm (${archive.packageName})")
    val installed = pm.getPackageInfo(packageName, flags)
    val mine = signatures(installed)
    if (mine.isEmpty() || signatures(archive) != mine) {
      throw IOException("APK ký bằng khoá khác bản đang cài — không cài đè được")
    }
  }

  private fun signatures(info: PackageInfo): Set<String> {
    val sigs =
      if (Build.VERSION.SDK_INT >= 28) {
        info.signingInfo?.let { si -> if (si.hasMultipleSigners()) si.apkContentsSigners else si.signingCertificateHistory }
      } else {
        @Suppress("DEPRECATION") info.signatures
      }
    return sigs.orEmpty().map { it.toCharsString() }.toSet()
  }

  private inner class Bridge {
    @JavascriptInterface
    fun safeAreaInsets(): String = insetsJson

    /** Màn đàn cần nằm ngang; thư viện và các màn khác giữ dọc. */
    @JavascriptInterface
    fun setPianoLandscape(enabled: Boolean) {
      runOnUiThread {
        requestedOrientation =
          if (enabled) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
          else ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
      }
    }

    /** Bắt đầu tải APK mới (chỉ https); false nếu đang tải hoặc URL không hợp lệ. Kết quả qua sự kiện `piem-update`. */
    @JavascriptInterface
    fun downloadUpdate(url: String, sha256: String): Boolean {
      if (!url.startsWith("https://") || downloading) return false
      downloading = true
      Thread({ download(url, sha256) }, "piem-update").start()
      return true
    }

    /**
     * Lưu tệp trang web tạo ra (dữ liệu tài khoản, bản nhạc xuất ra…) — WebView không tự tải được link `blob:`.
     * Android 10+: ghi vào thư mục Tải xuống (MediaStore, không cần quyền) → "downloads". Android 7–9: ghi vào cache
     * rồi mở bảng chia sẻ để người dùng chọn nơi lưu / ứng dụng → "shared". Lỗi → "error".
     */
    @JavascriptInterface
    fun saveFile(name: String, mime: String, base64: String): String =
      try {
        val bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT)
        val safeName = name.replace(Regex("[\\\\/:*?\"<>|]"), "_").ifBlank { "piem-file" }
        val type = mime.ifBlank { "application/octet-stream" }
        if (Build.VERSION.SDK_INT >= 29) {
          val values = android.content.ContentValues().apply {
            put(android.provider.MediaStore.MediaColumns.DISPLAY_NAME, safeName)
            put(android.provider.MediaStore.MediaColumns.MIME_TYPE, type)
            put(android.provider.MediaStore.MediaColumns.IS_PENDING, 1)
          }
          val resolver = contentResolver
          val uri = resolver.insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            ?: throw IOException("MediaStore không tạo được tệp")
          try {
            resolver.openOutputStream(uri)?.use { it.write(bytes) } ?: throw IOException("không mở được tệp để ghi")
            values.clear()
            values.put(android.provider.MediaStore.MediaColumns.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
          } catch (e: Exception) {
            resolver.delete(uri, null, null)
            throw e
          }
          "downloads"
        } else {
          val dir = File(cacheDir, "shared").apply { mkdirs() }
          val file = File(dir, safeName)
          file.writeBytes(bytes)
          val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.fileprovider", file)
          runOnUiThread {
            startActivity(
              Intent.createChooser(
                Intent(Intent.ACTION_SEND)
                  .setType(type)
                  .putExtra(Intent.EXTRA_STREAM, uri)
                  .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION),
                safeName,
              ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
          }
          "shared"
        }
      } catch (e: Exception) {
        android.util.Log.w("PiEm", "saveFile thất bại", e)
        "error"
      }

    /** "started" (đã mở trình cài đặt) · "permission" (đã mở trang cấp quyền cài) · "missing" (chưa tải). */
    @JavascriptInterface
    fun installUpdate(): String {
      val file = updateFile()
      if (!file.exists()) return "missing"
      if (Build.VERSION.SDK_INT >= 26 && !packageManager.canRequestPackageInstalls()) {
        runOnUiThread {
          startActivity(
            Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName"))
              .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
          )
        }
        return "permission"
      }
      val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.fileprovider", file)
      runOnUiThread {
        startActivity(
          Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK),
        )
      }
      return "started"
    }
  }
}

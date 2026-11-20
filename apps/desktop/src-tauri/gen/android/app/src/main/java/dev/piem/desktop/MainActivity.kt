package dev.piem.desktop

import android.content.res.Configuration
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

/**
 * PiEm (sửa tay, không phải file sinh tự động — giữ lại khi chạy lại `tauri android init`).
 *
 * - Nằm ngang: toàn màn hình kiểu immersive — ẩn thanh trạng thái + thanh điều hướng, vuốt từ mép để hiện tạm
 *   (BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE). Đàn 3D cần càng nhiều chiều cao càng tốt. Dọc: hiện lại các thanh.
 * - WebView vẽ tràn viền (edge-to-edge, bắt buộc từ targetSdk 35) và có thể báo env(safe-area-inset-*) = 0, nên
 *   activity báo vùng bị che (thanh hệ thống đang hiện + tai thỏ/camera) cho trang web theo px CSS:
 *   `window.PiEmNative.safeAreaInsets()` (JSON) và `window.__piemInsets` + sự kiện `piem-insets` khi đổi.
 *   Web đọc trong web/src/platform/safeArea.ts → biến CSS --native-safe-*.
 * - textZoom = 100: bố cục dùng chiều cao cố định cho nút/thanh; cỡ chữ hệ thống lớn làm chữ tràn khỏi nút.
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

  private inner class Bridge {
    @JavascriptInterface
    fun safeAreaInsets(): String = insetsJson
  }
}

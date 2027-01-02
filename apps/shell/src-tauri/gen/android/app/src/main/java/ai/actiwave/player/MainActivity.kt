package ai.actiwave.player

import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : TauriActivity() {
  /** 安装包里带着一部作品(ADR-099)= 独立游戏:黑底、全屏、屏幕常亮;横屏由出包时改清单。不带就是作品库 */
  private val isGame by lazy {
    runCatching { assets.open("content/manifest.json").close() }.isSuccess
  }
  private val screen = ScreenBridge()

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    if (isGame) {
      window.setBackgroundDrawable(ColorDrawable(Color.BLACK))
      window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      hideSystemBars()
    }
  }

  // 网页开始加载之前调用,桥在第一屏就能用
  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    if (isGame) webView.setBackgroundColor(Color.BLACK)
    // 双指缩放锁死(ADR-103);网页里另有 viewport 与 touch-action 两道
    webView.settings.setSupportZoom(false)
    webView.settings.builtInZoomControls = false
    webView.settings.displayZoomControls = false
    webView.addJavascriptInterface(screen, "ActiwaveScreen")
    // 监听放在外层容器上:放在 WebView 上会顶掉它自己的处理。只读不消费,原样往下传
    val content = findViewById<View>(android.R.id.content)
    val update = { insets: WindowInsetsCompat ->
      val next = measure(insets)
      if (next != screen.value) {
        screen.value = next
        webView.evaluateJavascript("window.dispatchEvent(new Event('actiwave:insets'))", null)
      }
    }
    ViewCompat.setOnApplyWindowInsetsListener(content) { _, insets ->
      update(insets)
      insets
    }
    // 建 WebView 时窗口可能已经派发过一轮:先取现成的,再要一轮新的
    ViewCompat.getRootWindowInsets(content)?.let(update)
    ViewCompat.requestApplyInsets(content)
  }

  // 切出去再回来、弹过输入法之后,系统会把状态栏放回来
  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus && isGame) hideSystemBars()
  }

  private fun hideSystemBars() {
    WindowCompat.getInsetsController(window, window.decorView).apply {
      systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
      hide(WindowInsetsCompat.Type.systemBars())
    }
  }

  /**
   * 四边要让开多少(设备像素,"上,右,下,左"):摄像头挖孔、刘海,以及正显示着的状态栏与导航条。
   * 全屏游戏里系统没报任何挖孔时,让开状态栏原本的高度:有的折叠屏内屏一角有摄像头却报 0(P-151),
   * 而摄像头总在状态栏那一条里
   */
  private fun measure(insets: WindowInsetsCompat): String {
    var box = insets.getInsets(WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.systemBars())
    val cutout = insets.getInsets(WindowInsetsCompat.Type.displayCutout())
    if (isGame && cutout == Insets.NONE) {
      box = Insets.max(box, Insets.of(0, insets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.statusBars()).top, 0, 0))
    }
    return "${box.top},${box.right},${box.bottom},${box.left}"
  }
}

/** 网页里的 window.ActiwaveScreen:只读,给出屏幕四边的遮挡。由 JS 线程调用 */
class ScreenBridge {
  @Volatile
  var value = "0,0,0,0"

  @JavascriptInterface
  fun insets(): String = value
}

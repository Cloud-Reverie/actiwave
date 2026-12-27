package ai.actiwave.player

import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Bundle
import android.view.WindowManager
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : TauriActivity() {
  /** 安装包里带着一部作品(ADR-099)= 独立游戏:黑底、全屏、屏幕常亮;横屏由出包时改清单。不带就是作品库 */
  private val isGame by lazy {
    runCatching { assets.open("content/manifest.json").close() }.isSuccess
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    if (isGame) {
      window.setBackgroundDrawable(ColorDrawable(Color.BLACK))
      window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      hideSystemBars()
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    if (isGame) webView.setBackgroundColor(Color.BLACK)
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
}

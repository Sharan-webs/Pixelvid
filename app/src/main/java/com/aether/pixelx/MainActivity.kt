package com.aether.pixelx

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import java.io.File

class MainActivity : AppCompatActivity() {

    lateinit var webView: WebView
        private set
    private lateinit var bridge: Bridge
    private var openSettingsOnDeny = false

    private val phoneLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
            if (openSettingsOnDeny && result.values.any { !it }) openAppSettings()
            pushPermissions()
        }

    private val notificationLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (openSettingsOnDeny && !granted) openNotificationSettings()
            pushPermissions()
        }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT

        val root = FrameLayout(this)
        root.setBackgroundColor(Color.parseColor("#07080A"))
        setContentView(root)

        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime()
            )
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }
        WindowInsetsControllerCompat(window, root).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        val mediaDir = File(filesDir, "media").apply { mkdirs() }
        val assetLoader = WebViewAssetLoader.Builder()
            .setDomain("appassets.androidplatform.net")
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .addPathHandler("/media/", WebViewAssetLoader.InternalStoragePathHandler(this, mediaDir))
            .build()

        webView = WebView(this)
        webView.setBackgroundColor(Color.parseColor("#07080A"))
        root.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )

        val debuggable = (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
        WebView.setWebContentsDebuggingEnabled(debuggable)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            cacheMode = WebSettings.LOAD_DEFAULT
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportZoom(false)
            textZoom = 100
        }
        webView.overScrollMode = View.OVER_SCROLL_NEVER

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? = assetLoader.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val host = request.url.host ?: return true
                // Keep the app inside the WebView; open everything else in the browser.
                if (host == "appassets.androidplatform.net") return false
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, request.url))
                } catch (_: Exception) {
                }
                return true
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            // the web view's grey "play" picture must never show while a video loads
            override fun getDefaultVideoPoster(): android.graphics.Bitmap? {
                val bmp = android.graphics.Bitmap.createBitmap(1, 1, android.graphics.Bitmap.Config.ARGB_8888)
                bmp.eraseColor(android.graphics.Color.BLACK)
                return bmp
            }

            override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                android.util.Log.d("pixelX-js", "${m.message()} (${m.sourceId()}:${m.lineNumber()})")
                return true
            }
        }

        bridge = Bridge(this, webView)
        webView.addJavascriptInterface(bridge, "Android")

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript("(window.__onBack ? window.__onBack() : false)") { r ->
                    if (r != "true") finish()
                }
            }
        })

        if (savedInstanceState == null) {
            webView.loadUrl("https://appassets.androidplatform.net/assets/index.html")
        } else {
            webView.restoreState(savedInstanceState)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onResume() {
        super.onResume()
        pushPermissions()
    }

    // The WebView is intentionally NOT paused when the app goes to the background, so that creating can continue.
    // Both calls below make sure Android's web engine keeps running its scripts while the screen is away.
    override fun onPause() {
        super.onPause()
        keepWebRunning()
    }

    override fun onStop() {
        super.onStop()
        keepWebRunning()
    }

    private fun keepWebRunning() {
        try {
            webView.onResume()
            webView.resumeTimers()
        } catch (_: Exception) {
        }
    }

    override fun onDestroy() {
        RenderService.stop(this)
        webView.removeJavascriptInterface("Android")
        webView.destroy()
        super.onDestroy()
    }

    // ---- permission helpers used by Bridge ----

    fun requestPermission(kind: String, settingsOnDeny: Boolean) {
        openSettingsOnDeny = settingsOnDeny
        when (kind) {
            "phone" -> {
                if (bridge.phoneOk()) {
                    pushPermissions()
                } else {
                    phoneLauncher.launch(
                        arrayOf(
                            Manifest.permission.READ_PHONE_STATE,
                            Manifest.permission.READ_PHONE_NUMBERS
                        )
                    )
                }
            }
            "notifications" -> {
                if (bridge.notificationsOn()) {
                    pushPermissions()
                } else if (Build.VERSION.SDK_INT >= 33) {
                    notificationLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                } else {
                    openNotificationSettings()
                }
            }
            "battery" -> {
                if (bridge.batteryOk()) {
                    pushPermissions()
                } else {
                    try {
                        startActivity(
                            Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS)
                                .setData(Uri.parse("package:$packageName"))
                        )
                    } catch (_: Exception) {
                        try {
                            startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                        } catch (_: Exception) {
                            openAppSettings()
                        }
                    }
                }
            }
        }
    }

    fun openAppSettings() {
        try {
            startActivity(
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                    .setData(Uri.parse("package:$packageName"))
            )
        } catch (_: Exception) {
        }
    }

    private fun openNotificationSettings() {
        try {
            startActivity(
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
            )
        } catch (_: Exception) {
            openAppSettings()
        }
    }

    fun pushPermissions() {
        if (!::bridge.isInitialized) return
        val json = bridge.permissionsJson()
        webView.post {
            webView.evaluateJavascript(
                "window.__native && window.__native.onPermissions && window.__native.onPermissions($json)",
                null
            )
        }
    }
}

package com.aether.pixelx

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.URL

/**
 * The small hidden browser the AI uses to read web pages and to download free pictures and music.
 * It is a second WebView with NO bridge to the app, it never shows on screen, and it only opens https pages.
 * Results go back to the main web UI as window.__mbDone(id, base64json) and window.__mbBytes(id, status, mime, base64).
 */
class MiniBrowser(private val activity: MainActivity, private val ui: WebView) {

    private val main = Handler(Looper.getMainLooper())
    private var wv: WebView? = null
    private var openId: String? = null

    // Sites the app never opens or downloads from (copyright / terms of service).
    private val blocked = listOf(
        "youtube.com", "youtu.be", "googlevideo.com", "pinterest.", "pinimg.com", "audio.com",
        "facebook.com", "instagram.com", "tiktok.com", "spotify.com", "soundcloud.com"
    )

    private fun hostOk(host: String?, dns: Boolean): Boolean {
        if (host.isNullOrBlank()) return false
        val h = host.lowercase()
        if (blocked.any { h.contains(it) }) return false
        if (h == "localhost" || h.endsWith(".local")) return false
        if (!dns) return true // the main thread must not do network lookups
        return try {
            val a = InetAddress.getByName(h)
            !(a.isLoopbackAddress || a.isSiteLocalAddress || a.isLinkLocalAddress || a.isAnyLocalAddress)
        } catch (_: Exception) {
            false
        }
    }

    private fun urlOk(url: String, dns: Boolean = true): Boolean = try {
        val u = URL(url)
        u.protocol == "https" && hostOk(u.host, dns)
    } catch (_: Exception) {
        false
    }

    private fun deliver(id: String, json: JSONObject) {
        val b64 = Base64.encodeToString(json.toString().toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
        main.post {
            ui.evaluateJavascript("window.__mbDone && window.__mbDone(${JSONObject.quote(id)},'$b64')", null)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun ensure(): WebView {
        wv?.let { return it }
        val w = WebView(activity)
        w.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            javaScriptCanOpenWindowsAutomatically = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            mediaPlaybackRequiresUserGesture = true
            cacheMode = WebSettings.LOAD_DEFAULT
        }
        w.alpha = 0f
        w.setBackgroundColor(0xFFFFFFFF.toInt())
        w.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                !urlOk(request.url.toString(), false)

            override fun onPageFinished(view: WebView, url: String?) {
                val id = openId ?: return
                // give scripts on the page a moment to draw their content
                main.postDelayed({
                    if (openId == id) {
                        openId = null
                        deliver(id, JSONObject().put("ok", true).put("url", url ?: ""))
                    }
                }, 900)
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (!request.isForMainFrame) return
                val id = openId ?: return
                openId = null
                deliver(id, JSONObject().put("ok", false).put("error", "load"))
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {}
        }
        // behind the main view, invisible and not touchable: the person never sees it
        val d = activity.resources.displayMetrics.density
        (ui.parent as? FrameLayout)?.addView(w, 0, FrameLayout.LayoutParams((412 * d).toInt(), (800 * d).toInt()))
        wv = w
        return w
    }

    fun open(id: String, url: String) {
        if (!urlOk(url)) {
            deliver(id, JSONObject().put("ok", false).put("error", "blocked"))
            return
        }
        main.post {
            try {
                openId = id
                ensure().loadUrl(url)
                main.postDelayed({
                    if (openId == id) {
                        openId = null
                        deliver(id, JSONObject().put("ok", false).put("error", "timeout"))
                    }
                }, 16000)
            } catch (e: Exception) {
                openId = null
                deliver(id, JSONObject().put("ok", false).put("error", "error"))
            }
        }
    }

    fun run(id: String, js: String) {
        main.post {
            try {
                ensure().evaluateJavascript(js) { r ->
                    deliver(id, JSONObject().put("ok", true).put("value", r ?: "null"))
                }
            } catch (e: Exception) {
                deliver(id, JSONObject().put("ok", false).put("error", "error"))
            }
        }
    }

    fun close() {
        main.post {
            try {
                openId = null
                wv?.loadUrl("about:blank")
            } catch (_: Exception) {
            }
        }
    }

    /** Downloads a file with the phone's own network stack (no browser CORS limits). */
    fun fetch(id: String, url: String, maxBytes: Int) {
        Thread {
            var status = -1
            var mime = ""
            var b64 = ""
            try {
                var current = url
                var hops = 0
                while (true) {
                    if (!urlOk(current) || hops > 4) throw Exception("blocked")
                    val conn = URL(current).openConnection() as HttpURLConnection
                    conn.instanceFollowRedirects = false
                    conn.connectTimeout = 15000
                    conn.readTimeout = 25000
                    conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 13) PixelXMotionLab")
                    status = conn.responseCode
                    if (status in 300..399) {
                        val loc = conn.getHeaderField("Location") ?: throw Exception("redirect")
                        current = URL(URL(current), loc).toString()
                        conn.disconnect()
                        hops++
                        continue
                    }
                    if (status !in 200..299) throw Exception("status")
                    mime = (conn.contentType ?: "").substringBefore(';').trim()
                    val len = conn.contentLength
                    if (len > maxBytes) throw Exception("big")
                    val out = ByteArrayOutputStream()
                    val buf = ByteArray(16384)
                    conn.inputStream.use { s ->
                        while (true) {
                            val n = s.read(buf)
                            if (n < 0) break
                            out.write(buf, 0, n)
                            if (out.size() > maxBytes) throw Exception("big")
                        }
                    }
                    b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
                    break
                }
            } catch (e: Exception) {
                status = -1
                b64 = ""
            }
            val st = status
            val mm = mime
            val bb = b64
            main.post {
                ui.evaluateJavascript(
                    "window.__mbBytes && window.__mbBytes(${JSONObject.quote(id)},$st,${JSONObject.quote(mm)},'$bb')",
                    null
                )
            }
        }.start()
    }
}

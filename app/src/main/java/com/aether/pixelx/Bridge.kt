package com.aether.pixelx

import android.Manifest
import android.annotation.SuppressLint
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.MediaStore
import android.provider.Settings
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.telephony.SubscriptionInfo
import android.telephony.SubscriptionManager
import android.telephony.TelephonyManager
import android.util.Base64
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.Toast
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale

/** Everything the web UI is allowed to ask the phone to do. Exposed to JS as `Android`. */
class Bridge(private val activity: MainActivity, private val webView: WebView) {

    private val main = Handler(Looper.getMainLooper())
    private val mediaDir = File(activity.filesDir, "media").apply { mkdirs() }
    // the app's own Gemini, and the AI providers a person can choose in Settings > AI (Custom API)
    private val allowedHosts = listOf(
        "https://generativelanguage.googleapis.com/",
        "https://api.groq.com/",
        "https://api.openai.com/",
        "https://openrouter.ai/"
    )

    // ---------------------------------------------------------------- device

    @SuppressLint("HardwareIds")
    @JavascriptInterface
    fun deviceId(): String =
        Settings.Secure.getString(activity.contentResolver, Settings.Secure.ANDROID_ID) ?: "unknown"

    @JavascriptInterface
    fun toast(message: String) {
        main.post { Toast.makeText(activity, message, Toast.LENGTH_SHORT).show() }
    }

    @JavascriptInterface
    fun exitApp() {
        main.post { activity.finishAndRemoveTask() }
    }

    // ----------------------------------------------------------- permissions

    fun notificationsOn(): Boolean = NotificationManagerCompat.from(activity).areNotificationsEnabled()

    fun batteryOk(): Boolean {
        val pm = activity.getSystemService(Context.POWER_SERVICE) as PowerManager
        return pm.isIgnoringBatteryOptimizations(activity.packageName)
    }

    fun phoneOk(): Boolean =
        granted(Manifest.permission.READ_PHONE_STATE) && granted(Manifest.permission.READ_PHONE_NUMBERS)

    private fun granted(p: String) =
        ContextCompat.checkSelfPermission(activity, p) == PackageManager.PERMISSION_GRANTED

    fun permissionsJson(): String =
        JSONObject()
            .put("notifications", notificationsOn())
            .put("battery", batteryOk())
            .put("phone", phoneOk())
            .toString()

    @JavascriptInterface
    fun permissions(): String = permissionsJson()

    @JavascriptInterface
    fun requestPermission(kind: String, settingsOnDeny: Boolean) {
        main.post { activity.requestPermission(kind, settingsOnDeny) }
    }

    @JavascriptInterface
    fun openSettings() {
        main.post { activity.openAppSettings() }
    }

    // ------------------------------------------------------------- SIM check

    /**
     * Basic SIM check.
     *  - no active SIM                         -> ok=false, reason="no_sim"
     *  - SIM number readable and different      -> ok=false, reason="mismatch"
     *  - SIM number readable and equal          -> ok=true,  verified=true
     *  - SIM present but carrier hides number   -> ok=true,  verified=false
     */
    @SuppressLint("MissingPermission", "HardwareIds")
    @Suppress("DEPRECATION")
    @JavascriptInterface
    fun checkSim(phone: String): String {
        val out = JSONObject()
        if (!phoneOk()) {
            return out.put("ok", false).put("reason", "no_permission").put("verified", false).toString()
        }
        val entered = last10(phone)
        try {
            val tm = activity.getSystemService(Context.TELEPHONY_SERVICE) as TelephonyManager
            val sm = activity.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE) as SubscriptionManager
            val subs: List<SubscriptionInfo> = try {
                sm.activeSubscriptionInfoList ?: emptyList()
            } catch (_: Exception) {
                emptyList()
            }
            val simPresent = subs.isNotEmpty() || tm.simState == TelephonyManager.SIM_STATE_READY
            if (!simPresent) {
                return out.put("ok", false).put("reason", "no_sim").put("verified", false).toString()
            }
            val numbers = mutableSetOf<String>()
            for (s in subs) {
                try {
                    val n = if (Build.VERSION.SDK_INT >= 33) sm.getPhoneNumber(s.subscriptionId) else s.number
                    if (!n.isNullOrBlank()) numbers.add(last10(n))
                } catch (_: Exception) {
                }
            }
            try {
                val line = tm.line1Number
                if (!line.isNullOrBlank()) numbers.add(last10(line))
            } catch (_: Exception) {
            }
            numbers.removeAll { it.length < 7 }
            return when {
                numbers.isEmpty() -> out.put("ok", true).put("reason", "unverified").put("verified", false)
                numbers.contains(entered) -> out.put("ok", true).put("reason", "ok").put("verified", true)
                else -> out.put("ok", false).put("reason", "mismatch").put("verified", false)
            }.toString()
        } catch (e: Exception) {
            return out.put("ok", false).put("reason", "no_sim").put("verified", false).toString()
        }
    }

    private fun last10(s: String): String {
        val d = s.filter { it.isDigit() }
        return if (d.length > 10) d.substring(d.length - 10) else d
    }

    // ------------------------------------------------------------------ HTTP
    // AI requests go through the phone's native stack (no browser CORS limits).

    @JavascriptInterface
    fun http(id: String, url: String, headersJson: String, body: String) {
        if (allowedHosts.none { url.startsWith(it) }) {
            reply(id, -2, "blocked host")
            return
        }
        Thread {
            var status: Int
            var text: String
            try {
                val conn = URL(url).openConnection() as HttpURLConnection
                conn.requestMethod = "POST"
                conn.connectTimeout = 20000
                conn.readTimeout = 300000
                conn.doOutput = true
                val h = JSONObject(headersJson)
                for (k in h.keys()) conn.setRequestProperty(k, h.getString(k))
                conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
                status = conn.responseCode
                val stream = if (status in 200..399) conn.inputStream else conn.errorStream
                text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
            } catch (e: Exception) {
                status = -1
                text = e.message ?: "network error"
            }
            reply(id, status, text)
        }.start()
    }

    private fun reply(id: String, status: Int, text: String) {
        val b64 = Base64.encodeToString(text.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
        main.post {
            webView.evaluateJavascript(
                "window.__native && window.__native.onHttp(${JSONObject.quote(id)},$status,'$b64')",
                null
            )
        }
    }

    // ------------------------------------------------------------ rendering

    @JavascriptInterface
    fun renderStart() {
        main.post {
            activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            try {
                RenderService.start(activity)
            } catch (_: Exception) {
            }
        }
    }

    @JavascriptInterface
    fun renderProgress(percent: Int, phase: String) {
        RenderService.progress(percent, phase)
    }

    @JavascriptInterface
    fun renderEnd() {
        main.post {
            activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            RenderService.stop(activity)
        }
    }

    // ----------------------------------------------------------------- media

    private fun safeName(name: String) = name.replace(Regex("[^A-Za-z0-9._-]"), "_")

    @JavascriptInterface
    fun beginMedia(name: String) {
        val f = File(mediaDir, safeName(name))
        if (f.exists()) f.delete()
        f.createNewFile()
    }

    @JavascriptInterface
    fun appendMedia(name: String, base64: String) {
        val bytes = Base64.decode(base64, Base64.DEFAULT)
        FileOutputStream(File(mediaDir, safeName(name)), true).use { it.write(bytes) }
    }

    /** Finishes a file; optionally copies it into the phone gallery. Returns JSON {url, gallery}. */
    @JavascriptInterface
    fun finishMedia(name: String, mime: String, toGallery: Boolean): String {
        val safe = safeName(name)
        val file = File(mediaDir, safe)
        var galleryUri = ""
        if (toGallery && file.exists()) {
            try {
                val isVideo = mime.startsWith("video")
                val collection = if (isVideo) MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                else MediaStore.Images.Media.EXTERNAL_CONTENT_URI
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, safe)
                    put(MediaStore.MediaColumns.MIME_TYPE, mime)
                    put(
                        MediaStore.MediaColumns.RELATIVE_PATH,
                        if (isVideo) "Movies/pixelX" else "Pictures/pixelX"
                    )
                    put(MediaStore.MediaColumns.IS_PENDING, 1)
                }
                val resolver = activity.contentResolver
                val uri = resolver.insert(collection, values)
                if (uri != null) {
                    resolver.openOutputStream(uri)?.use { out -> file.inputStream().use { it.copyTo(out) } }
                    values.clear()
                    values.put(MediaStore.MediaColumns.IS_PENDING, 0)
                    resolver.update(uri, values, null, null)
                    galleryUri = uri.toString()
                }
            } catch (_: Exception) {
            }
        }
        return JSONObject()
            .put("url", "https://appassets.androidplatform.net/media/$safe")
            .put("gallery", galleryUri)
            .toString()
    }

    /** Opens a web link (for example an Instagram profile) in the matching app or the browser. */
    @JavascriptInterface
    fun openLink(url: String) {
        main.post {
            try {
                val u = Uri.parse(url)
                if (u.scheme != "https") return@post
                activity.startActivity(Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (_: Exception) {
                Toast.makeText(activity, "No app found to open this link", Toast.LENGTH_SHORT).show()
            }
        }
    }

    private fun sizeOf(f: File): Long = if (f.isDirectory) (f.listFiles() ?: emptyArray()).sumOf { sizeOf(it) } else f.length()

    /** Clears the web cache and temporary files (never saved videos or images). Returns the bytes freed. */
    @JavascriptInterface
    fun refreshApp(): String {
        var freed = 0L
        try {
            listOfNotNull(activity.cacheDir, activity.externalCacheDir).forEach { dir ->
                dir.listFiles()?.forEach { f ->
                    val n = f.name.lowercase()
                    if (n.contains("webview") || n.contains("chromium")) return@forEach // the web view cleans its own cache below
                    freed += sizeOf(f)
                    f.deleteRecursively()
                }
            }
        } catch (_: Exception) {}
        main.post {
            try { webView.clearCache(true) } catch (_: Exception) {}
            Runtime.getRuntime().gc()
        }
        return JSONObject().put("freedBytes", freed).toString()
    }

    // ------------------------------------------------------------ mini browser (reading pages, downloading free media)

    private val mini = MiniBrowser(activity, webView)

    @JavascriptInterface
    fun mbOpen(id: String, url: String) = mini.open(id, url)

    @JavascriptInterface
    fun mbRun(id: String, js: String) = mini.run(id, js)

    @JavascriptInterface
    fun mbFetch(id: String, url: String, maxBytes: Int) = mini.fetch(id, url, maxBytes.coerceIn(1000, 12_000_000))

    @JavascriptInterface
    fun mbClose() = mini.close()

    // ------------------------------------------------------------ voice-over (the phone's own text to speech)

    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private val ttsFiles = java.util.concurrent.ConcurrentHashMap<String, File>()

    private fun ttsDeliver(id: String, b64: String, err: String) {
        main.post {
            webView.evaluateJavascript(
                "window.__ttsDone && window.__ttsDone(${JSONObject.quote(id)},'$b64',${JSONObject.quote(err)})",
                null
            )
        }
    }

    private fun ttsSpeak(id: String, text: String, lang: String, rate: Float) {
        val engine = tts
        if (engine == null || !ttsReady) {
            ttsDeliver(id, "", "init")
            return
        }
        try {
            val loc = Locale.forLanguageTag(if (lang.isBlank()) "en" else lang)
            if (engine.isLanguageAvailable(loc) >= TextToSpeech.LANG_AVAILABLE) {
                engine.setLanguage(loc)
            }
            engine.setSpeechRate(rate)
            val f = File(activity.cacheDir, "tts_" + id + ".wav")
            ttsFiles[id] = f
            val r = engine.synthesizeToFile(text, Bundle(), f, id)
            if (r != TextToSpeech.SUCCESS) {
                ttsFiles.remove(id)
                ttsDeliver(id, "", "start")
            }
        } catch (e: Exception) {
            ttsDeliver(id, "", "error")
        }
    }

    @JavascriptInterface
    fun ttsSynthesize(id: String, text: String, lang: String, rate: Float) {
        main.post {
            if (tts == null) {
                tts = TextToSpeech(activity) { status ->
                    ttsReady = status == TextToSpeech.SUCCESS
                    tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                        override fun onStart(utteranceId: String?) {}

                        override fun onDone(utteranceId: String?) {
                            val uid = utteranceId ?: return
                            val f = ttsFiles.remove(uid)
                            if (f == null || !f.exists()) {
                                ttsDeliver(uid, "", "nofile")
                                return
                            }
                            Thread {
                                try {
                                    val b64 = Base64.encodeToString(f.readBytes(), Base64.NO_WRAP)
                                    f.delete()
                                    ttsDeliver(uid, b64, "")
                                } catch (e: Exception) {
                                    ttsDeliver(uid, "", "read")
                                }
                            }.start()
                        }

                        override fun onError(utteranceId: String?) {
                            val uid = utteranceId ?: return
                            ttsFiles.remove(uid)
                            ttsDeliver(uid, "", "error")
                        }
                    })
                    ttsSpeak(id, text, lang, rate)
                }
            } else {
                ttsSpeak(id, text, lang, rate)
            }
        }
    }

    @JavascriptInterface
    fun openUri(uri: String, mime: String) {
        main.post {
            try {
                activity.startActivity(
                    Intent(Intent.ACTION_VIEW)
                        .setDataAndType(Uri.parse(uri), mime)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            } catch (_: Exception) {
                Toast.makeText(activity, "No app found to open this file", Toast.LENGTH_SHORT).show()
            }
        }
    }
}

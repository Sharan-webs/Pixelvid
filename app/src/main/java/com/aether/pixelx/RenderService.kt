package com.aether.pixelx

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/**
 * Foreground service that keeps the process alive while a video is being created.
 * Android requires a visible notification for this; it disappears when rendering ends.
 */
class RenderService : Service() {

    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        instance = this
        createChannel()
        startForeground(
            NOTIFICATION_ID,
            buildNotification(0, "Starting"),
            ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
        )
        if (wakeLock == null) {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "pixelX:render").apply {
                acquire(45 * 60 * 1000L)
            }
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        wakeLock?.let { if (it.isHeld) it.release() }
        wakeLock = null
        if (instance === this) instance = null
        super.onDestroy()
    }

    private fun createChannel() {
        val nm = getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL_ID) == null) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "Creating", NotificationManager.IMPORTANCE_LOW)
            )
        }
    }

    private fun buildNotification(percent: Int, phase: String): Notification {
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_render)
            .setContentTitle("PixelX Motion Lab is working on your creation")
            .setContentText(if (percent > 0) "$phase  $percent%" else phase)
            .setProgress(100, percent, percent <= 0)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(open)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    private fun update(percent: Int, phase: String) {
        val nm = getSystemService(NotificationManager::class.java)
        nm.notify(NOTIFICATION_ID, buildNotification(percent, phase))
    }

    companion object {
        private const val CHANNEL_ID = "render"
        private const val NOTIFICATION_ID = 4107
        @Volatile private var instance: RenderService? = null

        fun start(context: Context) {
            ContextCompat.startForegroundService(context, Intent(context, RenderService::class.java))
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, RenderService::class.java))
        }

        fun progress(percent: Int, phase: String) {
            instance?.update(percent.coerceIn(0, 100), phase)
        }
    }
}

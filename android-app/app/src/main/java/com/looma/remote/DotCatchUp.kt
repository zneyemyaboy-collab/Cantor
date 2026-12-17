package com.looma.remote

import android.Manifest
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.webkit.CookieManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

// Android can coalesce or defer scheduled work. This never keeps a WebView alive,
// receives credentials from JavaScript or registers an external push provider.
internal object DotAlerts {
    private const val JOB = 390017
    private val route = Regex("cantor-dot:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}-[0-9]{1,10}")
    private fun prefs(c: Context) = c.getSharedPreferences("cantor_dot_alerts", Context.MODE_PRIVATE)
    fun enabled(c: Context, id: String) = id.isNotEmpty() && prefs(c).getString("profile", "") == id

    fun select(c: Context, id: String?) {
        val scheduler = c.getSystemService(JobScheduler::class.java)
        scheduler.cancel(JOB)
        prefs(c).edit().remove("profile").apply()
        if (id == null) return
        val job = JobInfo.Builder(JOB, ComponentName(c, DotCatchUp::class.java))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPeriodic(15 * 60 * 1000L).build()
        if (scheduler.schedule(job) == JobScheduler.RESULT_SUCCESS) {
            prefs(c).edit().putString("profile", id).apply()
        }
    }

    fun refresh(c: Context, id: String, master: Boolean) {
        if (!enabled(c, id)) return
        if (!master) select(c, null)
        else if (c.getSystemService(JobScheduler::class.java).getPendingJob(JOB) == null) select(c, id)
    }

    @Synchronized fun post(c: Context, profile: String, target: String): Boolean {
        if (!route.matches(target) || ConnectionStore(c).getActiveProfileId() != profile) return false
        val key = "seen:$profile"
        val last = prefs(c).getString(key, "").orEmpty().split('|').filter { it.isNotBlank() }
        if (target in last) return true
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(c,
                Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false
        val manager = NotificationManagerCompat.from(c)
        if (!manager.areNotificationsEnabled()) return false
        val intent = Intent(c, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .putExtra("openThreadId", target).putExtra("noticeProfile", profile)
        val tap = PendingIntent.getActivity(c, (profile + target).hashCode(), intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notice = NotificationCompat.Builder(c, "looma_alerts_urgent")
            .setSmallIcon(R.mipmap.ic_launcher).setContentTitle("Cantor · Dot")
            .setContentText("有需要关注的消息，点此查看。")
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setAutoCancel(true)
            .setOnlyAlertOnce(true).setContentIntent(tap).build()
        manager.notify("cantor-dot:$profile", 1, notice)
        prefs(c).edit().putString(key, (last + target).takeLast(128).joinToString("|")).apply()
        return true
    }
}

class DotCatchUp : JobService() {
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var active: JobParameters? = null
    @Volatile private var request: HttpURLConnection? = null

    override fun onStartJob(params: JobParameters): Boolean {
        val store = ConnectionStore(this)
        val id = store.getActiveProfileId()
        if (!DotAlerts.enabled(this, id)) return false
        val profile = store.loadProfiles().firstOrNull { it.id == id } ?: return false
        val known = store.getLineId(id)
        if (known.isBlank() || !profile.origin.startsWith("https://")) return false
        active = params
        Thread({
            val target = runCatching {
                if (active !== params || probeLine(profile)?.lineId != known) return@runCatching null
                val endpoint = profileBase(profile) + "/api/attention/alerts"
                val session = CookieManager.getInstance().getCookie(endpoint)
                if (session.isNullOrEmpty() || active !== params) return@runCatching null
                val conn = URL(endpoint).openConnection() as HttpURLConnection
                request = conn
                try {
                    conn.instanceFollowRedirects = false
                    conn.useCaches = false
                    conn.connectTimeout = 5000
                    conn.readTimeout = 6000
                    conn.setRequestProperty("Cookie", session)
                    if (conn.responseCode != 200) return@runCatching null
                    val json = conn.inputStream.bufferedReader().use { reader ->
                        val buf = CharArray(65536)
                        var count = 0
                        while (count < buf.size) {
                            val n = reader.read(buf, count, buf.size-count)
                            if (n < 0) break
                            if (n == 0) return@runCatching null
                            count += n
                        }
                        if (count == buf.size) return@runCatching null
                        JSONObject(String(buf, 0, count))
                    }
                    json.optJSONArray("alerts")?.optJSONObject(0)?.optString("id")
                } finally {
                    conn.disconnect()
                    request = null
                }
            }.getOrNull()
            main.post {
                if (active === params) {
                    active = null
                    if (!target.isNullOrEmpty() && DotAlerts.enabled(this, id) && store.getLineId(id) == known) {
                        runCatching { DotAlerts.post(this, id, "cantor-dot:$target") }
                    }
                    jobFinished(params, false)
                }
            }
        }, "Cantor notification check").start()
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        if (active === params) {
            active = null
            request?.disconnect()
        }
        return false
    }
}

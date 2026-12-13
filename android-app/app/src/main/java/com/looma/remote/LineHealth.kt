package com.looma.remote

import android.os.SystemClock
import android.webkit.CookieManager
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

internal data class LineHealth(
    val profile: ConnectionProfile,
    val lineId: String,
    val latencyMs: Long,
    val authRequired: Boolean
)

private val temporaryHost = Regex(
    """\.(trycloudflare\.com|(?:(?:run|a\.free|free)\.)?pinggy(?:-free)?\.(?:link|net|io)|lhr\.life|localhost\.run)(?::\d+)?$""",
    RegexOption.IGNORE_CASE
)

internal fun linePriority(profile: ConnectionProfile): Int = when {
    profile.kind == "lan" -> 0
    temporaryHost.containsMatchIn(profile.origin) -> 2
    else -> 1
}

internal fun lineKind(profile: ConnectionProfile): String = when {
    relayPrefix(profile.connectUrl).isNotEmpty() -> "中继"
    profile.kind == "lan" -> "局域网"
    temporaryHost.containsMatchIn(profile.origin) -> "临时公网"
    profile.origin.startsWith("https://") -> "固定公网"
    else -> "自定义"
}

internal fun isEligibleAlternate(health: LineHealth, knownLineId: String): Boolean {
    if (knownLineId.isEmpty() || health.lineId != knownLineId) return false
    return !health.authRequired || health.profile.connectUrl.contains("/connect/")
}

// Use the WebView's first-party session only for the matching relay path.
// Never follow redirects with a relay session.
internal fun probeLine(profile: ConnectionProfile): LineHealth? {
    val start = SystemClock.elapsedRealtime()
    val base = profileBase(profile)
    val endpoint = "$base/health?lite=1"
    val isRelay = base != profile.origin
    val relayCookie = if (isRelay) {
        runCatching { CookieManager.getInstance().getCookie(endpoint).orEmpty() }.getOrDefault("")
    } else {
        ""
    }
    if (isRelay && relayCookie.isEmpty()) return null

    val connection = try {
        URL(endpoint).openConnection() as HttpURLConnection
    } catch (_: Exception) {
        return null
    }
    return try {
        connection.instanceFollowRedirects = false
        connection.connectTimeout = 2_500
        connection.readTimeout = if (isRelay) 5_000 else 2_500
        connection.useCaches = false
        connection.setRequestProperty("Cache-Control", "no-cache")
        if (isRelay) {
            connection.setRequestProperty("Cookie", relayCookie)
        } else {
            connection.setRequestProperty("X-Pinggy-No-Screen", "1")
        }
        if (connection.responseCode != 200) return null
        val body = connection.inputStream.bufferedReader(Charsets.UTF_8).use { reader ->
            val buffer = CharArray(4_096)
            var count = 0
            while (count < buffer.size) {
                val n = reader.read(buffer, count, buffer.size - count)
                if (n < 0) break
                count += n
            }
            if (count == buffer.size) return null
            String(buffer, 0, count)
        }
        val health = JSONObject(body)
        if (!health.optBoolean("ok") || health.optString("service") != "agent-control") return null
        LineHealth(
            profile = profile,
            lineId = health.optString("lineId"),
            latencyMs = SystemClock.elapsedRealtime() - start,
            authRequired = health.optBoolean("authRequired")
        )
    } catch (_: Exception) {
        null
    } finally {
        connection.disconnect()
    }
}

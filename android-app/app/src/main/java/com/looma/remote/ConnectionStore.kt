package com.looma.remote

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

data class ConnectionProfile(
    val id: String,
    val label: String,
    val origin: String,
    val connectUrl: String,
    val kind: String, // "lan" | "tunnel" | "custom"
    val updatedAt: Long
)

internal data class ParsedEndpoint(
    val valid: Boolean,
    val origin: String,
    val connectUrl: String,
    val host: String,
    val kind: String,
    val label: String
)

private val RELAY_CONNECT_RE = Regex("^/connect/([A-Za-z0-9_-]{1,48})/[^/]+/?$")
private val RELAY_PAGE_RE = Regex("^/i/([A-Za-z0-9_-]{1,48})(?:/.*)?$")
private val PROTOCOL_RE = Regex("^[a-zA-Z][a-zA-Z0-9+.-]*://")
private val AUTHORITY_BAD_CHARS_RE = Regex("[\\s\\\\@]")
private val AUTHORITY_PARTS_RE = Regex("^(\\[[a-f0-9:]+\\]|[^:]+)(?::([0-9]{1,5}))?$")
private val IPV4_RE = Regex("^\\d{1,3}(?:\\.\\d{1,3}){3}$")

// Direct pairing has one component after /connect. Relay pairing has
// two. Only the instance id belongs in URLs for health and mobile pages.
internal fun relayPrefix(raw: String): String {
    val path = raw.split('?', '#')[0].replace(Regex("^https?://[^/]+", RegexOption.IGNORE_CASE), "")
    val pair = RELAY_CONNECT_RE.matchEntire(path)
    if (pair != null) {
        return "/i/" + pair.groupValues[1]
    }
    val page = RELAY_PAGE_RE.matchEntire(path)
    return if (page != null) "/i/" + page.groupValues[1] else ""
}

internal fun profileBase(profile: ConnectionProfile): String =
    profile.origin + relayPrefix(profile.connectUrl)

internal fun matchesProfile(profile: ConnectionProfile, url: String): Boolean {
    val parsed = parseEndpointUrl(url)
    return parsed.valid &&
        profile.origin == parsed.origin &&
        relayPrefix(profile.connectUrl) == relayPrefix(parsed.connectUrl)
}

internal fun isPrivateLanHost(host: String): Boolean {
    if (host == "localhost" || host == "127.0.0.1" || host.endsWith(".local") || host == "[::1]") {
        return true
    }
    if (!IPV4_RE.matches(host)) return false
    val octets = host.split('.')
    if (octets.any { (it.toIntOrNull() ?: 999) > 255 }) return false
    val first = octets[0].toInt()
    val second = octets[1].toInt()
    if (first == 10) return true
    if (first == 192 && second == 168) return true
    if (first == 100 && second in 64..127) return true
    if (first == 172 && second in 16..31) return true
    return false
}

internal fun parseEndpointUrl(rawInput: String): ParsedEndpoint {
    val invalid = ParsedEndpoint(false, "", "", "", "custom", "")
    var normalized = rawInput.trim()
    if (normalized.isEmpty()) return invalid

    // Support looma://pair?url=<encoded>
    if (normalized.startsWith("looma://", ignoreCase = true)) {
        val inner = runCatching { Uri.parse(normalized).getQueryParameter("url")?.trim().orEmpty() }.getOrDefault("")
        if (inner.isEmpty()) return invalid
        normalized = inner
    }

    if (!normalized.startsWith("http://", ignoreCase = true) &&
        !normalized.startsWith("https://", ignoreCase = true)
    ) {
        if (PROTOCOL_RE.containsMatchIn(normalized)) return invalid
        val bareHost = normalized.split('/', ':', '?', '#')[0].lowercase()
        normalized = (if (isPrivateLanHost(bareHost)) "http://" else "https://") + normalized
    }

    val protoIdx = normalized.indexOf("://")
    if (protoIdx <= 0) return invalid
    val scheme = normalized.substring(0, protoIdx).lowercase()
    if (scheme != "http" && scheme != "https") return invalid

    val afterProto = normalized.substring(protoIdx + 3)
    if (afterProto.isEmpty() || afterProto.startsWith("/")) return invalid

    var authorityEnd = afterProto.length
    for (sep in charArrayOf('/', '?', '#')) {
        val idx = afterProto.indexOf(sep)
        if (idx in 0 until authorityEnd) authorityEnd = idx
    }
    var authority = afterProto.substring(0, authorityEnd).trim().lowercase()
    if (authority.isEmpty() || AUTHORITY_BAD_CHARS_RE.containsMatchIn(authority)) return invalid

    val match = AUTHORITY_PARTS_RE.matchEntire(authority) ?: return invalid
    val host = match.groupValues[1]
    val portStr = match.groupValues[2]
    if (portStr.isNotEmpty()) {
        val portNum = portStr.toIntOrNull() ?: return invalid
        if (portNum !in 1..65535) return invalid
        if ((scheme == "http" && portNum == 80) || (scheme == "https" && portNum == 443)) {
            authority = host
        }
    }

    val origin = "$scheme://$authority"
    val kind = when {
        isPrivateLanHost(host) -> "lan"
        host.endsWith(".trycloudflare.com") ||
            host.contains("pinggy") ||
            host.contains("ngrok") ||
            host.contains("tailscale") ||
            host.contains("ts.net") ||
            scheme == "https" -> "tunnel"
        else -> "custom"
    }

    val cleanUrl = origin + afterProto.substring(authorityEnd).trimEnd('/')
    val prefix = relayPrefix(cleanUrl)
    val label = when {
        prefix.isNotEmpty() -> "中继 · $host · ${prefix.substring(3).take(6)}"
        kind == "lan" -> "局域网 · $authority"
        host.endsWith(".trycloudflare.com") -> "Cloudflare 隧道 · ${host.substringBefore('.')}"
        kind == "tunnel" -> "公网线路 · $host"
        else -> "自定义 · $authority"
    }

    val pathOnly = afterProto.substring(authorityEnd).split('?', '#')[0]
    val connectUrl = if (pathOnly.startsWith("/connect/")) {
        cleanUrl
    } else {
        "$origin$prefix/m"
    }

    return ParsedEndpoint(
        valid = true,
        origin = origin,
        connectUrl = connectUrl,
        host = host,
        kind = kind,
        label = label
    )
}

class ConnectionStore(context: Context) {
    private val prefs = context.getSharedPreferences("looma_connections_v1", Context.MODE_PRIVATE)

    fun loadProfiles(): MutableList<ConnectionProfile> {
        val raw = prefs.getString(KEY_PROFILES, "[]") ?: "[]"
        val result = mutableListOf<ConnectionProfile>()
        try {
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val id = obj.optString("id").trim()
                val origin = obj.optString("origin").trim()
                if (id.isEmpty() || origin.isEmpty()) continue
                result.add(
                    ConnectionProfile(
                        id = id,
                        label = obj.optString("label", origin),
                        origin = origin,
                        connectUrl = obj.optString("connectUrl", "$origin/m"),
                        kind = obj.optString("kind", "custom"),
                        updatedAt = obj.optLong("updatedAt", 0L)
                    )
                )
            }
        } catch (_: Exception) {
            // Return empty list if stored JSON is corrupted.
        }
        return result.sortedByDescending { it.updatedAt }.toMutableList()
    }

    fun saveProfiles(profiles: List<ConnectionProfile>) {
        val arr = JSONArray()
        for (p in profiles.take(MAX_PROFILES)) {
            val obj = JSONObject()
            obj.put("id", p.id)
            obj.put("label", p.label)
            obj.put("origin", p.origin)
            obj.put("connectUrl", p.connectUrl)
            obj.put("kind", p.kind)
            obj.put("updatedAt", p.updatedAt)
            arr.put(obj)
        }
        prefs.edit().putString(KEY_PROFILES, arr.toString()).apply()
    }

    fun getLineId(profileId: String): String = prefs.getString("line_id_$profileId", "").orEmpty()

    fun rememberLineId(profileId: String, lineId: String) {
        if (getLineId(profileId) != lineId) {
            prefs.edit().putString("line_id_$profileId", lineId).apply()
        }
    }

    fun getActiveProfileId(): String = prefs.getString(KEY_ACTIVE_ID, "") ?: ""

    fun setActiveProfileId(id: String) {
        prefs.edit().putString(KEY_ACTIVE_ID, id).apply()
    }

    fun setActiveProfile(id: String): ConnectionProfile? {
        val list = loadProfiles()
        val idx = list.indexOfFirst { it.id == id }
        if (idx < 0) return null
        val updated = list[idx].copy(updatedAt = System.currentTimeMillis())
        list[idx] = updated
        saveProfiles(list)
        setActiveProfileId(updated.id)
        return updated
    }

    fun upsertFromUrl(rawInput: String): ConnectionProfile? {
        val parsed = parseEndpointUrl(rawInput)
        if (!parsed.valid) return null

        val list = loadProfiles()
        val now = System.currentTimeMillis()
        val existingIdx = list.indexOfFirst { matchesProfile(it, parsed.connectUrl) }
        var id = if (existingIdx >= 0) list[existingIdx].id else "p_$now"
        if (existingIdx < 0) {
            while (list.any { it.id == id }) {
                id += "_"
            }
        }
        val profile = ConnectionProfile(
            id = id,
            label = parsed.label,
            origin = parsed.origin,
            connectUrl = parsed.connectUrl,
            kind = parsed.kind,
            updatedAt = now
        )
        val nextList = mutableListOf(profile)
        for (i in list.indices) {
            if (i != existingIdx) nextList.add(list[i])
        }
        saveProfiles(nextList.take(MAX_PROFILES))
        setActiveProfileId(profile.id)
        return profile
    }

    fun deleteProfile(id: String): MutableList<ConnectionProfile> {
        val next = loadProfiles().filterNot { it.id == id }.toMutableList()
        saveProfiles(next)
        prefs.edit().remove("line_id_$id").apply()
        if (getActiveProfileId() == id) {
            setActiveProfileId(next.firstOrNull()?.id ?: "")
        }
        return next
    }

    companion object {
        private const val KEY_PROFILES = "profiles_json"
        private const val KEY_ACTIVE_ID = "active_profile_id"
        private const val MAX_PROFILES = 12
    }
}

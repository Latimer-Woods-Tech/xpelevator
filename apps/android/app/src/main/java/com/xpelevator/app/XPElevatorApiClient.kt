package com.xpelevator.app

import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL

class UntrustedHostException(message: String) : SecurityException(message)

class UnauthorizedException(message: String) : Exception(message)

class ApiException(val statusCode: Int, message: String) : Exception(message)

data class MobileUser(
    val id: String,
    val email: String?,
    val name: String?,
    val role: String
)

data class MobileOrg(
    val id: String,
    val name: String?,
    val slug: String?,
    val plan: String
)

data class XpSummary(
    val totalXp: Int,
    val level: Int,
    val completedSessions: Int,
    val totalSessions: Int,
    val averageScore: Double?,
    val lastSessionAt: String?
)

data class MobileMeResponse(
    val user: MobileUser,
    val org: MobileOrg?,
    val xp: XpSummary
)

enum class FloorStatus {
    UPCOMING,
    CURRENT,
    CLEARED
}

data class ElevatorFloor(
    val floorNumber: Int,
    val minXp: Int,
    val status: FloorStatus
)

object XpFloorCalculator {
    const val XP_PER_FLOOR = 500

    fun floorForXp(totalXp: Int): Int {
        val safeXp = totalXp.coerceAtLeast(0)
        return (safeXp / XP_PER_FLOOR) + 1
    }

    fun xpIntoCurrentFloor(totalXp: Int): Int {
        val safeXp = totalXp.coerceAtLeast(0)
        return safeXp % XP_PER_FLOOR
    }

    fun xpToNextFloor(totalXp: Int): Int {
        return XP_PER_FLOOR - xpIntoCurrentFloor(totalXp)
    }

    fun floorProgressFraction(totalXp: Int): Float {
        return xpIntoCurrentFloor(totalXp).toFloat() / XP_PER_FLOOR.toFloat()
    }

    fun buildFloorStack(currentFloor: Int, levelsAbove: Int = 2, levelsBelow: Int = 2): List<ElevatorFloor> {
        val safeCurrent = currentFloor.coerceAtLeast(1)
        val topFloor = safeCurrent + levelsAbove.coerceAtLeast(0)
        val bottomFloor = (safeCurrent - levelsBelow.coerceAtLeast(0)).coerceAtLeast(1)
        return (topFloor downTo bottomFloor).map { floor ->
            val status = when {
                floor > safeCurrent -> FloorStatus.UPCOMING
                floor == safeCurrent -> FloorStatus.CURRENT
                else -> FloorStatus.CLEARED
            }
            ElevatorFloor(
                floorNumber = floor,
                minXp = (floor - 1) * XP_PER_FLOOR,
                status = status
            )
        }
    }
}

fun JSONObject.optNullableString(key: String): String? {
    return if (!has(key) || isNull(key)) null else optString(key)
}

fun JSONObject.optNullableDouble(key: String): Double? {
    return if (!has(key) || isNull(key)) null else optDouble(key).takeIf { !it.isNaN() }
}

data class HttpResponse(
    val statusCode: Int,
    val body: String
)

fun interface HttpTransport {
    fun get(uri: URI, headers: Map<String, String>): HttpResponse
}

class HttpURLConnectionTransport(
    private val connectTimeoutMs: Int = 10_000,
    private val readTimeoutMs: Int = 10_000
) : HttpTransport {
    override fun get(uri: URI, headers: Map<String, String>): HttpResponse {
        val connection = (URL(uri.toString()).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            instanceFollowRedirects = false
            connectTimeout = connectTimeoutMs
            readTimeout = readTimeoutMs
            headers.forEach { (key, value) -> setRequestProperty(key, value) }
        }
        return try {
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
            HttpResponse(statusCode = code, body = body)
        } finally {
            connection.disconnect()
        }
    }
}

class XPElevatorApiClient(
    private val transport: HttpTransport = HttpURLConnectionTransport()
) {
    companion object {
        const val BASE_URL = "https://xpelevator.com"
        const val ALLOWED_HOST = "xpelevator.com"
        const val MOBILE_ME_PATH = "/api/mobile/me"

        fun requireTrustedUrl(rawUrl: String): URI {
            val trimmed = rawUrl.trim()
            if (trimmed.isEmpty()) {
                throw UntrustedHostException("URL must not be empty")
            }
            val uri = try {
                URI(trimmed)
            } catch (e: Exception) {
                throw UntrustedHostException("Invalid URL: ${e.message}")
            }
            if (!"https".equals(uri.scheme, ignoreCase = true)) {
                throw UntrustedHostException("Only HTTPS requests to $ALLOWED_HOST are permitted")
            }
            if (!ALLOWED_HOST.equals(uri.host, ignoreCase = true)) {
                throw UntrustedHostException("Untrusted host: ${uri.host ?: "<none>"}")
            }
            if (uri.userInfo != null) {
                throw UntrustedHostException("URL userInfo is not permitted")
            }
            if (uri.port != -1 && uri.port != 443) {
                throw UntrustedHostException("Non-standard port ${uri.port} is not permitted")
            }
            return uri
        }

        fun parseMobileMeResponse(jsonBody: String): MobileMeResponse {
            val root = JSONObject(jsonBody)
            val userObj = root.getJSONObject("user")
            val user = MobileUser(
                id = userObj.getString("id"),
                email = userObj.optNullableString("email"),
                name = userObj.optNullableString("name"),
                role = userObj.optNullableString("role") ?: "MEMBER"
            )

            val org = if (!root.has("org") || root.isNull("org")) {
                null
            } else {
                val orgObj = root.getJSONObject("org")
                MobileOrg(
                    id = orgObj.getString("id"),
                    name = orgObj.optNullableString("name"),
                    slug = orgObj.optNullableString("slug"),
                    plan = orgObj.optNullableString("plan") ?: "FREE"
                )
            }

            val xpObj = root.getJSONObject("xp")
            val xp = XpSummary(
                totalXp = xpObj.optInt("totalXp", 0),
                level = xpObj.optInt("level", 1),
                completedSessions = xpObj.optInt("completedSessions", 0),
                totalSessions = xpObj.optInt("totalSessions", 0),
                averageScore = xpObj.optNullableDouble("averageScore"),
                lastSessionAt = xpObj.optNullableString("lastSessionAt")
            )

            return MobileMeResponse(user = user, org = org, xp = xp)
        }

        private fun parseErrorMessage(body: String, fallback: String): String {
            if (body.isBlank()) return fallback
            return try {
                JSONObject(body).optNullableString("error")?.takeIf { it.isNotBlank() } ?: fallback
            } catch (_: Exception) {
                fallback
            }
        }
    }

    fun fetchMe(bearerToken: String, baseUrl: String = BASE_URL): MobileMeResponse {
        val trimmedToken = bearerToken.trim()
        if (trimmedToken.isEmpty()) {
            throw UnauthorizedException("Bearer token is required")
        }

        val targetUrl = "${baseUrl.trimEnd('/')}$MOBILE_ME_PATH"
        // Pin host strictly BEFORE attaching Authorization header or issuing network I/O.
        val trustedUri = requireTrustedUrl(targetUrl)

        val headers = mapOf(
            "Authorization" to "Bearer $trimmedToken",
            "Accept" to "application/json"
        )

        val response = try {
            transport.get(trustedUri, headers)
        } catch (e: IOException) {
            throw ApiException(0, "Network error connecting to XPElevator: ${e.message ?: "unknown"}")
        }

        return when (response.statusCode) {
            in 200..299 -> parseMobileMeResponse(response.body)
            401 -> throw UnauthorizedException(
                parseErrorMessage(response.body, "Invalid or expired Bearer token")
            )
            else -> throw ApiException(
                response.statusCode,
                parseErrorMessage(response.body, "XPElevator API error (${response.statusCode})")
            )
        }
    }
}

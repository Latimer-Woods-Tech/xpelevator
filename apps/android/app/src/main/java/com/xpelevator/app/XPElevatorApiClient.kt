package com.xpelevator.app

import org.json.JSONArray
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

data class SandboxScenarioPreset(
    val id: String,
    val label: String,
    val badge: String,
    val customerName: String,
    val customerRole: String,
    val openingLine: String,
    val persona: String
) {
    companion object {
        val ALL = listOf(
            SandboxScenarioPreset(
                id = "angry-churn",
                label = "Angry Churn Save",
                badge = "Retention",
                customerName = "Marcus Vance",
                customerRole = "VP of Operations",
                openingLine = "Two outages in three weeks cost my team half a day. Send me the cancellation form right now.",
                persona = "angry"
            ),
            SandboxScenarioPreset(
                id = "price-shock",
                label = "Price Shock Objection",
                badge = "Sales",
                customerName = "Elena Brooks",
                customerRole = "Director of Finance",
                openingLine = "Your renewal quote came in 40% higher than what we budgeted. Give me one reason not to cut seats today.",
                persona = "skeptical"
            ),
            SandboxScenarioPreset(
                id = "skeptical-client",
                label = "Skeptical New Client",
                badge = "Advisory",
                customerName = "Dana Ortiz",
                customerRole = "Team Lead",
                openingLine = "We bought two training tools last year and my team stopped opening both after week two. What makes yours different?",
                persona = "skeptical"
            )
        )
    }
}

data class SandboxTurnMessage(
    val role: String,
    val content: String
)

data class SandboxCriterionResult(
    val id: String,
    val label: String,
    val score: Double,
    val feedback: String
)

data class SandboxScorecardResult(
    val overallScore: Double,
    val turningPointQuote: String,
    val nextStepTip: String,
    val criteriaScores: List<SandboxCriterionResult>
)

data class SandboxTurnResult(
    val reply: String,
    val turn: Int,
    val done: Boolean,
    val scorecard: SandboxScorecardResult?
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
    val body: String,
    val rawBytes: ByteArray = body.toByteArray(Charsets.UTF_8)
)

fun interface HttpTransport {
    fun get(uri: URI, headers: Map<String, String>): HttpResponse

    fun request(
        method: String,
        uri: URI,
        headers: Map<String, String>,
        body: ByteArray? = null
    ): HttpResponse = get(uri, headers)
}

class HttpURLConnectionTransport(
    private val connectTimeoutMs: Int = 12_000,
    private val readTimeoutMs: Int = 15_000
) : HttpTransport {
    override fun get(uri: URI, headers: Map<String, String>): HttpResponse {
        return request("GET", uri, headers, null)
    }

    override fun request(
        method: String,
        uri: URI,
        headers: Map<String, String>,
        body: ByteArray?
    ): HttpResponse {
        val connection = (URL(uri.toString()).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            instanceFollowRedirects = false
            connectTimeout = connectTimeoutMs
            readTimeout = readTimeoutMs
            headers.forEach { (key, value) -> setRequestProperty(key, value) }
            if (body != null) {
                doOutput = true
                setFixedLengthStreamingMode(body.size)
            }
        }
        return try {
            if (body != null) {
                connection.outputStream.use { out -> out.write(body) }
            }
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            val bytes = stream?.use { it.readBytes() } ?: ByteArray(0)
            HttpResponse(
                statusCode = code,
                body = bytes.toString(Charsets.UTF_8),
                rawBytes = bytes
            )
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
        const val SANDBOX_PATH = "/api/sandbox"
        const val VOICE_SPEAK_PATH = "/api/voice/speak"
        const val VOICE_TRANSCRIBE_PATH = "/api/voice/transcribe"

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

        fun parseSandboxTurnResponse(jsonBody: String): SandboxTurnResult {
            val root = JSONObject(jsonBody)
            val reply = root.getString("reply")
            val turn = root.optInt("turn", 1)
            val done = root.optBoolean("done", false)
            val scObj = if (root.has("scorecard") && !root.isNull("scorecard")) {
                root.getJSONObject("scorecard")
            } else {
                null
            }
            val scorecard = scObj?.let { card ->
                val arr = card.optJSONArray("criteriaScores") ?: JSONArray()
                val criteria = mutableListOf<SandboxCriterionResult>()
                for (i in 0 until arr.length()) {
                    val item = arr.getJSONObject(i)
                    criteria.add(
                        SandboxCriterionResult(
                            id = item.optString("id", "c$i"),
                            label = item.optString("label", "Criterion"),
                            score = item.optDouble("score", 0.0),
                            feedback = item.optString("feedback", "")
                        )
                    )
                }
                SandboxScorecardResult(
                    overallScore = card.optDouble("overallScore", 0.0),
                    turningPointQuote = card.optString("turningPointQuote", ""),
                    nextStepTip = card.optString("nextStepTip", ""),
                    criteriaScores = criteria
                )
            }
            return SandboxTurnResult(
                reply = reply,
                turn = turn,
                done = done,
                scorecard = scorecard
            )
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

    fun deleteAccount(bearerToken: String, baseUrl: String = BASE_URL) {
        val trimmedToken = bearerToken.trim()
        if (trimmedToken.isEmpty()) {
            throw UnauthorizedException("Bearer token is required")
        }
        val trustedUri = requireTrustedUrl("${baseUrl.trimEnd('/')}$MOBILE_ME_PATH")
        val headers = mapOf(
            "Authorization" to "Bearer $trimmedToken",
            "Accept" to "application/json"
        )
        val response = try {
            transport.request("DELETE", trustedUri, headers, null)
        } catch (e: IOException) {
            throw ApiException(0, "Network error deleting account: ${e.message ?: "unknown"}")
        }
        when (response.statusCode) {
            in 200..299 -> return
            401 -> throw UnauthorizedException(
                parseErrorMessage(response.body, "Invalid or expired Bearer token")
            )
            else -> throw ApiException(
                response.statusCode,
                parseErrorMessage(response.body, "Could not delete account (${response.statusCode})")
            )
        }
    }

    fun runSandboxTurn(
        scenarioId: String,
        message: String,
        history: List<SandboxTurnMessage>,
        baseUrl: String = BASE_URL
    ): SandboxTurnResult {
        val trustedUri = requireTrustedUrl("${baseUrl.trimEnd('/')}$SANDBOX_PATH")
        val historyJson = JSONArray()
        for (item in history) {
            historyJson.put(
                JSONObject()
                    .put("role", item.role)
                    .put("content", item.content)
            )
        }
        val payload = JSONObject()
            .put("scenarioId", scenarioId)
            .put("message", message)
            .put("history", historyJson)
            .toString()
            .toByteArray(Charsets.UTF_8)

        val headers = mapOf(
            "Accept" to "application/json",
            "Content-Type" to "application/json"
        )
        val response = try {
            transport.request("POST", trustedUri, headers, payload)
        } catch (e: IOException) {
            throw ApiException(0, "Network error reaching rehearsal room: ${e.message ?: "unknown"}")
        }
        return when (response.statusCode) {
            in 200..299 -> parseSandboxTurnResponse(response.body)
            else -> throw ApiException(
                response.statusCode,
                parseErrorMessage(response.body, "Could not send response (${response.statusCode})")
            )
        }
    }

    fun synthesizeSpeech(
        bearerToken: String?,
        text: String,
        persona: String = "default",
        baseUrl: String = BASE_URL
    ): ByteArray? {
        val token = bearerToken?.trim().orEmpty()
        if (token.isEmpty()) return null
        val trustedUri = requireTrustedUrl("${baseUrl.trimEnd('/')}$VOICE_SPEAK_PATH")
        val payload = JSONObject()
            .put("text", text)
            .put("persona", persona)
            .toString()
            .toByteArray(Charsets.UTF_8)
        val headers = mapOf(
            "Authorization" to "Bearer $token",
            "Accept" to "audio/mpeg",
            "Content-Type" to "application/json"
        )
        return try {
            val res = transport.request("POST", trustedUri, headers, payload)
            if (res.statusCode in 200..299 && res.rawBytes.isNotEmpty()) res.rawBytes else null
        } catch (_: Exception) {
            null
        }
    }

    fun transcribeAudio(
        bearerToken: String?,
        audioBytes: ByteArray,
        mimeType: String = "audio/mp4",
        baseUrl: String = BASE_URL
    ): String? {
        val token = bearerToken?.trim().orEmpty()
        if (token.isEmpty() || audioBytes.isEmpty()) return null
        val trustedUri = requireTrustedUrl("${baseUrl.trimEnd('/')}$VOICE_TRANSCRIBE_PATH")
        val headers = mapOf(
            "Authorization" to "Bearer $token",
            "Accept" to "application/json",
            "Content-Type" to mimeType
        )
        return try {
            val res = transport.request("POST", trustedUri, headers, audioBytes)
            if (res.statusCode !in 200..299) return null
            JSONObject(res.body).optNullableString("transcript")?.trim()?.takeIf { it.isNotEmpty() }
        } catch (_: Exception) {
            null
        }
    }
}

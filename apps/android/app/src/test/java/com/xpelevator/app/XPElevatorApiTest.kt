package com.xpelevator.app

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.net.URI

class XPElevatorApiTest {

    @Test
    fun fetchMe_decodesUserOrgAndXpPayload() {
        var capturedUri: URI? = null
        var capturedHeaders: Map<String, String> = emptyMap()

        val client = XPElevatorApiClient { uri, headers ->
            capturedUri = uri
            capturedHeaders = headers
            HttpResponse(
                statusCode = 200,
                body = """
                    {
                      "user": {
                        "id": "usr_123",
                        "email": "alex@xpelevator.com",
                        "name": "Alex Rivera",
                        "role": "ADMIN"
                      },
                      "org": {
                        "id": "org_456",
                        "name": "Apex Sales",
                        "slug": "apex-sales",
                        "plan": "PRO"
                      },
                      "xp": {
                        "totalXp": 1840,
                        "level": 4,
                        "completedSessions": 2,
                        "totalSessions": 3,
                        "averageScore": 82.0,
                        "lastSessionAt": "2026-12-28T20:00:00.000Z"
                      }
                    }
                """.trimIndent()
            )
        }

        val response = client.fetchMe("jwt.token.value")

        assertEquals(URI("https://xpelevator.com/api/mobile/me"), capturedUri)
        assertEquals("Bearer jwt.token.value", capturedHeaders["Authorization"])
        assertEquals("application/json", capturedHeaders["Accept"])

        assertEquals("usr_123", response.user.id)
        assertEquals("alex@xpelevator.com", response.user.email)
        assertEquals("Alex Rivera", response.user.name)
        assertEquals("ADMIN", response.user.role)

        assertEquals("org_456", response.org?.id)
        assertEquals("Apex Sales", response.org?.name)
        assertEquals("apex-sales", response.org?.slug)
        assertEquals("PRO", response.org?.plan)

        assertEquals(1840, response.xp.totalXp)
        assertEquals(4, response.xp.level)
        assertEquals(2, response.xp.completedSessions)
        assertEquals(3, response.xp.totalSessions)
        assertEquals(82.0, response.xp.averageScore!!, 0.001)
        assertEquals("2026-12-28T20:00:00.000Z", response.xp.lastSessionAt)
    }

    @Test
    fun optNullableString_handlesJsonNullAndMissingKeysWithoutCoercingToNullString() {
        val json = JSONObject(
            """
            {
              "present": "hello",
              "explicitNull": null
            }
            """.trimIndent()
        )

        assertEquals("hello", json.optNullableString("present"))
        assertNull(json.optNullableString("explicitNull"))
        assertNull(json.optNullableString("missingKey"))

        val decoded = XPElevatorApiClient.parseMobileMeResponse(
            """
            {
              "user": {
                "id": "usr_nulls",
                "email": null,
                "name": null,
                "role": "MEMBER"
              },
              "org": null,
              "xp": {
                "totalXp": 0,
                "level": 1,
                "completedSessions": 0,
                "totalSessions": 0,
                "averageScore": null,
                "lastSessionAt": null
              }
            }
            """.trimIndent()
        )

        assertNull(decoded.user.email)
        assertNull(decoded.user.name)
        assertNull(decoded.org)
        assertNull(decoded.xp.averageScore)
        assertNull(decoded.xp.lastSessionAt)
    }

    @Test
    fun fetchMe_rejectsUntrustedHostsBeforeAttachingBearerToken() {
        var transportCalls = 0
        val client = XPElevatorApiClient { _, _ ->
            transportCalls += 1
            HttpResponse(200, "{}")
        }

        val untrustedBases = listOf(
            "http://xpelevator.com",
            "https://evil.example.com",
            "https://xpelevator.com.evil.example",
            "https://xpelevator.com:8443",
            "https://user@xpelevator.com"
        )

        for (badBase in untrustedBases) {
            try {
                client.fetchMe("secret-bearer-token", baseUrl = badBase)
                fail("Expected UntrustedHostException for $badBase")
            } catch (_: UntrustedHostException) {
                // Expected
            }
        }

        assertEquals(0, transportCalls)
    }

    @Test
    fun fetchMe_throwsUnauthorizedExceptionOn401() {
        val client = XPElevatorApiClient { _, _ ->
            HttpResponse(
                statusCode = 401,
                body = """{"error":"Invalid or expired token"}"""
            )
        }

        try {
            client.fetchMe("expired.token")
            fail("Expected UnauthorizedException")
        } catch (e: UnauthorizedException) {
            assertEquals("Invalid or expired token", e.message)
        }
    }

    @Test
    fun signOut_clearsSessionProfileTokenAndErrorState() {
        val client = XPElevatorApiClient { _, _ ->
            HttpResponse(
                statusCode = 200,
                body = """
                    {
                      "user": { "id": "u1", "email": "u@xpelevator.com", "name": "Taylor", "role": "MEMBER" },
                      "org": null,
                      "xp": { "totalXp": 500, "level": 2, "completedSessions": 1, "totalSessions": 1, "averageScore": 40.0, "lastSessionAt": null }
                    }
                """.trimIndent()
            )
        }
        val testScope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val viewModel = XPElevatorViewModel(
            apiClient = client,
            ioDispatcher = Dispatchers.Unconfined,
            scopeOverride = testScope
        )

        viewModel.onTokenInputChanged("session-jwt-secret")
        viewModel.signInWithToken()

        assertTrue(viewModel.uiState.value.isAuthenticated)
        assertTrue(viewModel.hasActiveToken())
        assertEquals("", viewModel.uiState.value.tokenInput)
        assertEquals(500, viewModel.uiState.value.profile?.xp?.totalXp)

        viewModel.signOut()

        assertFalse(viewModel.uiState.value.isAuthenticated)
        assertFalse(viewModel.hasActiveToken())
        assertNull(viewModel.uiState.value.profile)
        assertNull(viewModel.uiState.value.errorMessage)
        assertEquals("", viewModel.uiState.value.tokenInput)
    }

    @Test
    fun xpFloorCalculator_computesFloorsProgressAndStack() {
        assertEquals(1, XpFloorCalculator.floorForXp(0))
        assertEquals(1, XpFloorCalculator.floorForXp(499))
        assertEquals(2, XpFloorCalculator.floorForXp(500))
        assertEquals(4, XpFloorCalculator.floorForXp(1840))

        assertEquals(340, XpFloorCalculator.xpIntoCurrentFloor(1840))
        assertEquals(160, XpFloorCalculator.xpToNextFloor(1840))
        assertEquals(0.68f, XpFloorCalculator.floorProgressFraction(1840), 0.001f)

        val stack = XpFloorCalculator.buildFloorStack(currentFloor = 4, levelsAbove = 1, levelsBelow = 2)
        assertEquals(listOf(5, 4, 3, 2), stack.map { it.floorNumber })
        assertEquals(FloorStatus.UPCOMING, stack[0].status)
        assertEquals(FloorStatus.CURRENT, stack[1].status)
        assertEquals(FloorStatus.CLEARED, stack[2].status)
        assertEquals(FloorStatus.CLEARED, stack[3].status)
    }

    @Test
    fun externalBrowserHelper_excludesOwnPackageName() {
        val selected = ExternalBrowserHelper.selectExternalBrowserPackage(
            candidatePackages = listOf("com.xpelevator.app", "com.android.chrome", "org.mozilla.firefox"),
            ownPackageName = "com.xpelevator.app"
        )
        assertEquals("com.android.chrome", selected)

        val onlySelf = ExternalBrowserHelper.selectExternalBrowserPackage(
            candidatePackages = listOf("com.xpelevator.app"),
            ownPackageName = "com.xpelevator.app"
        )
        assertNull(onlySelf)
    }

    @Test
    fun extractCallbackToken_parsesDeepLinkTokenAndRejectsOtherSchemes() {
        assertEquals(
            "eyJhbGciOiJIUzI1NiJ9.abc.def",
            ExternalBrowserHelper.extractCallbackToken("xpelevator://auth?token=eyJhbGciOiJIUzI1NiJ9.abc.def")
        )
        assertNull(ExternalBrowserHelper.extractCallbackToken("https://evil.example/auth?token=steal"))
        assertNull(ExternalBrowserHelper.extractCallbackToken("xpelevator://other?token=abc"))
        assertNull(ExternalBrowserHelper.extractCallbackToken(""))
    }

    @Test
    fun deleteAccount_and_parseSandboxTurnResponse_succeedAndClearSession() {
        var sawDelete = false
        val transport = object : HttpTransport {
            override fun get(uri: URI, headers: Map<String, String>): HttpResponse {
                return HttpResponse(
                    statusCode = 200,
                    body = """
                        {
                          "user": { "id": "u1", "email": "u@xpelevator.com", "name": "Taylor", "role": "MEMBER" },
                          "org": null,
                          "xp": { "totalXp": 100, "level": 1, "completedSessions": 1, "totalSessions": 1, "averageScore": 8.0, "lastSessionAt": null }
                        }
                    """.trimIndent()
                )
            }

            override fun request(
                method: String,
                uri: URI,
                headers: Map<String, String>,
                body: ByteArray?
            ): HttpResponse {
                if (method == "DELETE" && uri == URI("https://xpelevator.com/api/mobile/me")) {
                    sawDelete = true
                    return HttpResponse(200, """{"deleted":true}""")
                }
                return get(uri, headers)
            }
        }

        val client = XPElevatorApiClient(transport)
        val testScope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val viewModel = XPElevatorViewModel(
            apiClient = client,
            ioDispatcher = Dispatchers.Unconfined,
            scopeOverride = testScope
        )

        viewModel.signInWithToken("valid-jwt")
        assertTrue(viewModel.uiState.value.isAuthenticated)

        viewModel.deleteAccount()
        assertTrue(sawDelete)
        assertFalse(viewModel.uiState.value.isAuthenticated)
        assertFalse(viewModel.hasActiveToken())

        val turn = XPElevatorApiClient.parseSandboxTurnResponse(
            """
            {
              "reply": "Fair enough, send the audit by 3 PM.",
              "turn": 3,
              "done": true,
              "scorecard": {
                "overallScore": 8.7,
                "turningPointQuote": "I own this outage personally.",
                "nextStepTip": "Confirm exact follow-up time.",
                "criteriaScores": [
                  { "id": "ownership", "label": "Ownership", "score": 9.0, "feedback": "Strong accountability." }
                ]
              }
            }
            """.trimIndent()
        )
        assertTrue(turn.done)
        assertEquals(8.7, turn.scorecard!!.overallScore, 0.001)
        assertEquals(1, turn.scorecard!!.criteriaScores.size)
    }
}

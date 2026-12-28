import Foundation
import XCTest
@testable import XPElevator

private final class SpyTokenStore: TokenStore {
    var storedToken: String?
    private(set) var readCount = 0
    private(set) var saveCount = 0
    private(set) var clearCount = 0

    init(storedToken: String? = nil) {
        self.storedToken = storedToken
    }

    func readToken() throws -> String? {
        readCount += 1
        return storedToken
    }

    func saveToken(_ token: String) throws {
        saveCount += 1
        storedToken = token
    }

    func clearToken() throws {
        clearCount += 1
        storedToken = nil
    }
}

private final class MockHTTPTransport: HTTPTransport {
    var nextHandler: ((URLRequest) throws -> (Data, URLResponse))?
    private(set) var capturedRequests: [URLRequest] = []

    func data(for request: URLRequest) async throws -> (Data, URLResponse) {
        capturedRequests.append(request)
        guard let handler = nextHandler else {
            fatalError("MockHTTPTransport.nextHandler was not set")
        }
        return try handler(request)
    }
}

final class XPElevatorApiTests: XCTestCase {
    func testFetchMeDecodesUserOrgAndXpSummary() async throws {
        let tokenStore = SpyTokenStore(storedToken: "jwt-abc-123")
        let transport = MockHTTPTransport()
        let json = """
        {
          "user": {
            "id": "usr_123",
            "email": "trainee@xpelevator.com",
            "name": "Alex Mercer",
            "role": "MEMBER"
          },
          "org": {
            "id": "org_456",
            "name": "Apex Practice Group",
            "slug": "apex-practice",
            "plan": "PRO"
          },
          "xp": {
            "totalXp": 1250,
            "level": 3,
            "completedSessions": 4,
            "totalSessions": 5,
            "averageScore": 8.4,
            "lastSessionAt": "2026-12-28T18:00:00.000Z"
          }
        }
        """.data(using: .utf8)!

        transport.nextHandler = { request in
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: 200,
                httpVersion: nil,
                headerFields: ["Content-Type": "application/json"]
            )!
            return (json, response)
        }

        let client = XPElevatorApiClient(transport: transport, tokenStore: tokenStore)
        let me = try await client.fetchMe()

        XCTAssertEqual(tokenStore.readCount, 1)
        XCTAssertEqual(transport.capturedRequests.count, 1)
        XCTAssertEqual(
            transport.capturedRequests[0].value(forHTTPHeaderField: "Authorization"),
            "Bearer jwt-abc-123"
        )
        XCTAssertEqual(me.user.id, "usr_123")
        XCTAssertEqual(me.user.email, "trainee@xpelevator.com")
        XCTAssertEqual(me.user.role, "MEMBER")
        XCTAssertEqual(me.org?.name, "Apex Practice Group")
        XCTAssertEqual(me.org?.plan, "PRO")
        XCTAssertEqual(me.xp.totalXp, 1250)
        XCTAssertEqual(me.xp.level, 3)
        XCTAssertEqual(me.xp.completedSessions, 4)
        XCTAssertEqual(me.xp.averageScore, 8.4)
    }

    func testFetchMeDecodesNullOrgAndNullableXpFields() async throws {
        let tokenStore = SpyTokenStore(storedToken: "jwt-solo")
        let transport = MockHTTPTransport()
        let json = """
        {
          "user": {
            "id": "usr_solo",
            "email": null,
            "name": null,
            "role": "ADMIN"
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
        """.data(using: .utf8)!

        transport.nextHandler = { request in
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: 200,
                httpVersion: nil,
                headerFields: nil
            )!
            return (json, response)
        }

        let client = XPElevatorApiClient(transport: transport, tokenStore: tokenStore)
        let me = try await client.fetchMe()

        XCTAssertNil(me.org)
        XCTAssertNil(me.user.email)
        XCTAssertNil(me.xp.averageScore)
        XCTAssertEqual(me.xp.level, 1)
    }

    func testRejectsUntrustedHostsBeforeReadingTokenStoreOrSendingRequest() async {
        let untrustedURLs = [
            URL(string: "http://xpelevator.com/api/mobile/me")!,
            URL(string: "https://evil.xpelevator.com/api/mobile/me")!,
            URL(string: "https://attacker.example/api/mobile/me")!,
            URL(string: "https://xpelevator.com:8443/api/mobile/me")!
        ]

        for badURL in untrustedURLs {
            let tokenStore = SpyTokenStore(storedToken: "super-secret-bearer")
            let transport = MockHTTPTransport()
            let client = XPElevatorApiClient(transport: transport, tokenStore: tokenStore)

            do {
                _ = try await client.fetchMe(endpointURL: badURL)
                XCTFail("Expected untrustedHost error for \(badURL.absoluteString)")
            } catch let error as XPElevatorApiError {
                if case .untrustedHost = error {
                    // Expected
                } else {
                    XCTFail("Unexpected XPElevatorApiError: \(error)")
                }
            } catch {
                XCTFail("Unexpected error type: \(error)")
            }

            XCTAssertEqual(tokenStore.readCount, 0, "Must not read TokenStore for untrusted URL \(badURL)")
            XCTAssertTrue(transport.capturedRequests.isEmpty, "Must not perform HTTP call for \(badURL)")
        }
    }

    func testDisambiguates401MissingVsExpiredToken() async {
        let cases: [(String, UnauthorizedReason)] = [
            ("{\"error\":\"Authentication required\"}", .missingToken),
            ("{\"error\":\"Invalid or expired token\"}", .expiredOrInvalidToken("Invalid or expired token"))
        ]

        for (payload, expectedReason) in cases {
            let tokenStore = SpyTokenStore(storedToken: "stale-jwt")
            let transport = MockHTTPTransport()
            transport.nextHandler = { request in
                let response = HTTPURLResponse(
                    url: request.url!,
                    statusCode: 401,
                    httpVersion: nil,
                    headerFields: nil
                )!
                return (payload.data(using: .utf8)!, response)
            }

            let client = XPElevatorApiClient(transport: transport, tokenStore: tokenStore)

            do {
                _ = try await client.fetchMe()
                XCTFail("Expected 401 unauthorized error")
            } catch let error as XPElevatorApiError {
                XCTAssertEqual(error, .unauthorized(expectedReason))
            } catch {
                XCTFail("Unexpected error: \(error)")
            }
        }
    }

    func testExchangeSessionForTokenSavesTokenInStore() async throws {
        let tokenStore = SpyTokenStore()
        let transport = MockHTTPTransport()
        let json = """
        {
          "token": "minted-jwt-999",
          "expiresAt": "2026-12-28T23:00:00.000Z",
          "user": {
            "id": "usr_123",
            "email": "trainee@xpelevator.com",
            "name": "Alex Mercer"
          }
        }
        """.data(using: .utf8)!

        transport.nextHandler = { request in
            XCTAssertEqual(request.httpMethod, "POST")
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: 200,
                httpVersion: nil,
                headerFields: nil
            )!
            return (json, response)
        }

        let client = XPElevatorApiClient(transport: transport, tokenStore: tokenStore)
        let exchange = try await client.exchangeSessionForToken()

        XCTAssertEqual(exchange.token, "minted-jwt-999")
        XCTAssertEqual(tokenStore.saveCount, 1)
        XCTAssertEqual(tokenStore.storedToken, "minted-jwt-999")
    }

    func testFloorProgressComputation() {
        let floor1Start = FloorProgress.compute(totalXp: 0)
        XCTAssertEqual(floor1Start.floorNumber, 1)
        XCTAssertEqual(floor1Start.xpIntoCurrentFloor, 0)
        XCTAssertEqual(floor1Start.xpToNextFloor, 500)
        XCTAssertEqual(floor1Start.tierLabel, "Ground Lobby")

        let floor1Edge = FloorProgress.compute(totalXp: 499)
        XCTAssertEqual(floor1Edge.floorNumber, 1)
        XCTAssertEqual(floor1Edge.xpIntoCurrentFloor, 499)
        XCTAssertEqual(floor1Edge.xpToNextFloor, 1)

        let floor2Start = FloorProgress.compute(totalXp: 500)
        XCTAssertEqual(floor2Start.floorNumber, 2)
        XCTAssertEqual(floor2Start.xpIntoCurrentFloor, 0)
        XCTAssertEqual(floor2Start.xpToNextFloor, 500)
        XCTAssertEqual(floor2Start.tierLabel, "Rising Floor")

        let floor3Mid = FloorProgress.compute(totalXp: 1250)
        XCTAssertEqual(floor3Mid.floorNumber, 3)
        XCTAssertEqual(floor3Mid.xpIntoCurrentFloor, 250)
        XCTAssertEqual(floor3Mid.xpToNextFloor, 250)
        XCTAssertEqual(floor3Mid.progressFraction, 0.5, accuracy: 0.0001)

        let clampedNegative = FloorProgress.compute(totalXp: -40)
        XCTAssertEqual(clampedNegative.floorNumber, 1)
        XCTAssertEqual(clampedNegative.totalXp, 0)
    }

    @MainActor
    func testSignOutClearsStoredTokenAndResetsState() {
        let tokenStore = SpyTokenStore(storedToken: "active-jwt")
        let client = XPElevatorApiClient(transport: MockHTTPTransport(), tokenStore: tokenStore)
        let state = ElevatorAppState(apiClient: client, tokenStore: tokenStore)
        state.isAuthenticated = true
        state.selectedFloor = .profile

        state.signOut()

        XCTAssertFalse(state.isAuthenticated)
        XCTAssertNil(state.profile)
        XCTAssertEqual(state.selectedFloor, .lobby)
        XCTAssertEqual(tokenStore.clearCount, 1)
        XCTAssertNil(tokenStore.storedToken)
    }
}

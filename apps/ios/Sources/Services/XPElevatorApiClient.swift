import Foundation

public protocol HTTPTransport {
    func data(for request: URLRequest) async throws -> (Data, URLResponse)
}

extension URLSession: HTTPTransport {}

public enum UnauthorizedReason: Equatable {
    case missingToken
    case expiredOrInvalidToken(String)

    public var userFacingMessage: String {
        switch self {
        case .missingToken:
            return "Authentication is required. Sign in on xpelevator.com or paste a mobile access token."
        case .expiredOrInvalidToken(let detail):
            return "Your mobile session expired or was rejected (\(detail)). Please sign in again."
        }
    }
}

public enum XPElevatorApiError: Error, Equatable, LocalizedError {
    case untrustedHost(String)
    case missingAuthToken
    case unauthorized(UnauthorizedReason)
    case httpError(statusCode: Int, message: String?)
    case invalidResponse
    case decodingFailed
    case networkError(String)

    public var errorDescription: String? {
        switch self {
        case .untrustedHost(let url):
            return "Blocked request to untrusted host: \(url). Only https://xpelevator.com is permitted."
        case .missingAuthToken:
            return "No mobile access token is stored. Sign in to connect your account."
        case .unauthorized(let reason):
            return reason.userFacingMessage
        case .httpError(let statusCode, let message):
            if let message = message, !message.isEmpty {
                return "Server returned \(statusCode): \(message)"
            }
            return "Server returned unexpected status \(statusCode)."
        case .invalidResponse:
            return "Received an invalid response from xpelevator.com."
        case .decodingFailed:
            return "Could not read profile data from xpelevator.com."
        case .networkError(let detail):
            return "Network error: \(detail)"
        }
    }
}

public final class XPElevatorApiClient {
    public static let allowedHost = "xpelevator.com"
    public static let defaultBaseURL = URL(string: "https://xpelevator.com")!

    private let baseURL: URL
    private let transport: HTTPTransport
    private let tokenStore: TokenStore
    private let decoder: JSONDecoder
    private let encoder: JSONEncoder

    public init(
        baseURL: URL = XPElevatorApiClient.defaultBaseURL,
        transport: HTTPTransport = URLSession.shared,
        tokenStore: TokenStore = KeychainTokenStore()
    ) {
        self.baseURL = baseURL
        self.transport = transport
        self.tokenStore = tokenStore
        self.decoder = JSONDecoder()
        self.encoder = JSONEncoder()
    }

    public static func validateTrustedURL(_ url: URL) throws {
        guard
            let scheme = url.scheme?.lowercased(),
            scheme == "https",
            let host = url.host?.lowercased(),
            host == allowedHost,
            url.user == nil,
            url.password == nil,
            (url.port == nil || url.port == 443)
        else {
            throw XPElevatorApiError.untrustedHost(url.absoluteString)
        }
    }

    public func fetchMe(endpointURL: URL? = nil) async throws -> MobileMeResponse {
        let targetURL = endpointURL ?? baseURL.appendingPathComponent("api/mobile/me")

        // Pin strictly to https://xpelevator.com BEFORE reading TokenStore or attaching Bearer credentials.
        try Self.validateTrustedURL(targetURL)

        let rawToken = try tokenStore.readToken()?.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let token = rawToken, !token.isEmpty else {
            throw XPElevatorApiError.missingAuthToken
        }

        var request = URLRequest(url: targetURL)
        request.httpMethod = "GET"
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")

        let (data, httpResponse) = try await perform(request)

        switch httpResponse.statusCode {
        case 200...299:
            do {
                return try decoder.decode(MobileMeResponse.self, from: data)
            } catch {
                throw XPElevatorApiError.decodingFailed
            }
        case 401:
            throw disambiguate401(from: data)
        default:
            let message = decodeServerError(from: data)
            throw XPElevatorApiError.httpError(statusCode: httpResponse.statusCode, message: message)
        }
    }

    public func exchangeSessionForToken(endpointURL: URL? = nil) async throws -> MobileTokenExchangeResponse {
        let targetURL = endpointURL ?? baseURL.appendingPathComponent("api/mobile/auth/token")
        try Self.validateTrustedURL(targetURL)

        var request = URLRequest(url: targetURL)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")

        let (data, httpResponse) = try await perform(request)

        switch httpResponse.statusCode {
        case 200...299:
            do {
                let response = try decoder.decode(MobileTokenExchangeResponse.self, from: data)
                try tokenStore.saveToken(response.token)
                return response
            } catch let storeError as TokenStoreError {
                throw XPElevatorApiError.networkError("Keychain error: \(storeError)")
            } catch {
                throw XPElevatorApiError.decodingFailed
            }
        case 401:
            throw disambiguate401(from: data)
        default:
            let message = decodeServerError(from: data)
            throw XPElevatorApiError.httpError(statusCode: httpResponse.statusCode, message: message)
        }
    }

    public func runSandboxTurn(
        scenarioId: String,
        message: String,
        history: [SandboxMessage],
        endpointURL: URL? = nil
    ) async throws -> SandboxTurnResponse {
        let targetURL = endpointURL ?? baseURL.appendingPathComponent("api/sandbox")

        // Pin strictly to https://xpelevator.com BEFORE sending any rehearsal payload.
        try Self.validateTrustedURL(targetURL)

        let payload = SandboxTurnRequest(
            scenarioId: scenarioId,
            message: message,
            history: history
        )

        var request = URLRequest(url: targetURL)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        do {
            request.httpBody = try encoder.encode(payload)
        } catch {
            throw XPElevatorApiError.invalidResponse
        }

        let (data, httpResponse) = try await perform(request)

        switch httpResponse.statusCode {
        case 200...299:
            do {
                return try decoder.decode(SandboxTurnResponse.self, from: data)
            } catch {
                throw XPElevatorApiError.decodingFailed
            }
        default:
            let message = decodeServerError(from: data)
            throw XPElevatorApiError.httpError(statusCode: httpResponse.statusCode, message: message)
        }
    }

    public func deleteAccount(endpointURL: URL? = nil) async throws {
        let targetURL = endpointURL ?? baseURL.appendingPathComponent("api/mobile/me")
        try Self.validateTrustedURL(targetURL)

        let rawToken = try tokenStore.readToken()?.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let token = rawToken, !token.isEmpty else {
            throw XPElevatorApiError.missingAuthToken
        }

        var request = URLRequest(url: targetURL)
        request.httpMethod = "DELETE"
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")

        let (data, httpResponse) = try await perform(request)

        switch httpResponse.statusCode {
        case 200...299:
            try? tokenStore.clearToken()
        case 401:
            throw disambiguate401(from: data)
        default:
            let message = decodeServerError(from: data)
            throw XPElevatorApiError.httpError(statusCode: httpResponse.statusCode, message: message)
        }
    }

    public func synthesizeSpeech(
        text: String,
        persona: String = "default",
        endpointURL: URL? = nil
    ) async throws -> Data {
        let targetURL = endpointURL ?? baseURL.appendingPathComponent("api/voice/speak")
        try Self.validateTrustedURL(targetURL)

        let rawToken = try tokenStore.readToken()?.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let token = rawToken, !token.isEmpty else {
            throw XPElevatorApiError.missingAuthToken
        }

        let bodyObj: [String: String] = ["text": text, "persona": persona]
        var request = URLRequest(url: targetURL)
        request.httpMethod = "POST"
        request.setValue("audio/mpeg", forHTTPHeaderField: "Accept")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.httpBody = try? JSONSerialization.data(withJSONObject: bodyObj)

        let (data, httpResponse) = try await perform(request)
        switch httpResponse.statusCode {
        case 200...299:
            guard !data.isEmpty else { throw XPElevatorApiError.invalidResponse }
            return data
        case 401:
            throw disambiguate401(from: data)
        default:
            let message = decodeServerError(from: data)
            throw XPElevatorApiError.httpError(statusCode: httpResponse.statusCode, message: message)
        }
    }

    public func transcribeAudio(
        audioData: Data,
        mimeType: String = "audio/mp4",
        endpointURL: URL? = nil
    ) async throws -> String {
        let targetURL = endpointURL ?? baseURL.appendingPathComponent("api/voice/transcribe")
        try Self.validateTrustedURL(targetURL)

        let rawToken = try tokenStore.readToken()?.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let token = rawToken, !token.isEmpty else {
            throw XPElevatorApiError.missingAuthToken
        }

        var request = URLRequest(url: targetURL)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(mimeType, forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.httpBody = audioData

        let (data, httpResponse) = try await perform(request)
        switch httpResponse.statusCode {
        case 200...299:
            guard
                let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                let transcript = json["transcript"] as? String
            else {
                throw XPElevatorApiError.decodingFailed
            }
            return transcript.trimmingCharacters(in: .whitespacesAndNewlines)
        case 401:
            throw disambiguate401(from: data)
        default:
            let message = decodeServerError(from: data)
            throw XPElevatorApiError.httpError(statusCode: httpResponse.statusCode, message: message)
        }
    }

    private func perform(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await transport.data(for: request)
        } catch {
            throw XPElevatorApiError.networkError(error.localizedDescription)
        }

        guard let httpResponse = response as? HTTPURLResponse else {
            throw XPElevatorApiError.invalidResponse
        }
        return (data, httpResponse)
    }

    private func disambiguate401(from data: Data) -> XPElevatorApiError {
        let serverMessage = decodeServerError(from: data)
        if let msg = serverMessage, msg.caseInsensitiveCompare("Authentication required") == .orderedSame {
            return .unauthorized(.missingToken)
        }
        return .unauthorized(.expiredOrInvalidToken(serverMessage ?? "Invalid or expired token"))
    }

    private func decodeServerError(from data: Data) -> String? {
        guard !data.isEmpty else { return nil }
        return try? decoder.decode(MobileApiErrorPayload.self, from: data).error
    }
}

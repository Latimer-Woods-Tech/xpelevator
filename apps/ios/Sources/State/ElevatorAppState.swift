import AuthenticationServices
import Foundation
import SwiftUI

@MainActor
public final class ElevatorAppState: ObservableObject {
    @Published public var isAuthenticated = false
    @Published public var isLoading = false
    @Published public var profile: MobileMeResponse?
    @Published public var selectedFloor: ElevatorFloor = .lobby
    @Published public var errorBanner: String?
    @Published public var authErrorNotice: String?

    private let apiClient: XPElevatorApiClient
    private let tokenStore: TokenStore
    private let hapticTicker: HapticTicker
    private let webSignInCoordinator: WebSignInCoordinator

    public init(
        apiClient: XPElevatorApiClient = XPElevatorApiClient(),
        tokenStore: TokenStore = KeychainTokenStore(),
        hapticTicker: HapticTicker? = nil,
        webSignInCoordinator: WebSignInCoordinator? = nil
    ) {
        self.apiClient = apiClient
        self.tokenStore = tokenStore
        self.hapticTicker = hapticTicker ?? HapticTicker()
        self.webSignInCoordinator = webSignInCoordinator ?? WebSignInCoordinator()
    }

    public var floorProgress: FloorProgress {
        FloorProgress.compute(totalXp: profile?.xp.totalXp ?? 0)
    }

    public func bootstrap() async {
        do {
            if let existing = try tokenStore.readToken(), !existing.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                await refreshProfile()
            } else {
                isAuthenticated = false
                profile = nil
            }
        } catch {
            isAuthenticated = false
            profile = nil
            authErrorNotice = "Unable to read credentials from Keychain."
        }
    }

    public func selectFloor(_ floor: ElevatorFloor) {
        guard floor != selectedFloor else { return }
        withAnimation(.spring(response: 0.34, dampingFraction: 0.82)) {
            selectedFloor = floor
        }
        hapticTicker.playFloorTick()
    }

    public func signInWithPastedToken(_ rawToken: String) async {
        let trimmed = rawToken.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            authErrorNotice = "Paste a valid XPElevator mobile token to continue."
            return
        }

        authErrorNotice = nil
        errorBanner = nil

        do {
            try tokenStore.saveToken(trimmed)
        } catch {
            authErrorNotice = "Failed to store token securely in Keychain."
            return
        }

        await refreshProfile()
    }

    public func signInWithWebSession() async {
        authErrorNotice = nil
        errorBanner = nil
        isLoading = true
        defer { isLoading = false }

        do {
            if let callbackToken = try await webSignInCoordinator.startWebSignIn() {
                try tokenStore.saveToken(callbackToken)
                await refreshProfile()
                return
            }

            // Fallback: exchange shared NextAuth cookie session if present.
            _ = try await apiClient.exchangeSessionForToken()
            await refreshProfile()
        } catch let authError as ASWebAuthenticationSessionError where authError.code == .canceledLogin {
            authErrorNotice = "Web sign-in was cancelled. You can also paste a mobile token below."
        } catch let apiError as XPElevatorApiError {
            handleApiError(apiError)
        } catch {
            authErrorNotice = "Web sign-in could not complete. Try pasting a mobile token or signing in via Safari."
        }
    }

    public func exchangeActiveSessionAfterSafariSignIn() async {
        authErrorNotice = nil
        errorBanner = nil
        isLoading = true
        defer { isLoading = false }

        do {
            _ = try await apiClient.exchangeSessionForToken()
            await refreshProfile()
        } catch let apiError as XPElevatorApiError {
            handleApiError(apiError)
        } catch {
            authErrorNotice = "Session exchange failed. Sign in at xpelevator.com/login or paste your mobile token."
        }
    }

    public func refreshProfile() async {
        isLoading = true
        errorBanner = nil
        defer { isLoading = false }

        do {
            let me = try await apiClient.fetchMe()
            profile = me
            isAuthenticated = true
            authErrorNotice = nil
        } catch let apiError as XPElevatorApiError {
            handleApiError(apiError)
        } catch {
            errorBanner = "Unable to reach xpelevator.com. Please try again."
        }
    }

    public func signOut() {
        try? tokenStore.clearToken()
        profile = nil
        isAuthenticated = false
        selectedFloor = .lobby
        errorBanner = nil
        authErrorNotice = nil
        hapticTicker.playFloorTick()
    }

    public func deleteAccount() async {
        isLoading = true
        errorBanner = nil
        defer { isLoading = false }

        do {
            try await apiClient.deleteAccount()
            signOut()
        } catch let apiError as XPElevatorApiError {
            handleApiError(apiError)
        } catch {
            errorBanner = "Could not delete your account right now. Please try again."
        }
    }

    private func handleApiError(_ error: XPElevatorApiError) {
        switch error {
        case .unauthorized(let reason):
            try? tokenStore.clearToken()
            profile = nil
            isAuthenticated = false
            authErrorNotice = reason.userFacingMessage
        case .missingAuthToken:
            profile = nil
            isAuthenticated = false
            authErrorNotice = error.errorDescription
        default:
            errorBanner = error.errorDescription ?? "Unexpected error."
        }
    }
}

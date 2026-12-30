import AuthenticationServices
import SafariServices
import SwiftUI
import UIKit

public enum XPElevatorLinks {
    public static let loginURL = URL(string: "https://xpelevator.com/login?mobile=1")!
    public static let privacyURL = URL(string: "https://xpelevator.com/privacy")!
    public static let termsURL = URL(string: "https://xpelevator.com/terms")!
    public static let accountURL = URL(string: "https://xpelevator.com/account")!
    public static let callbackScheme = "xpelevator"
}

@MainActor
public final class WebSignInCoordinator: NSObject, ASWebAuthenticationPresentationContextProviding {
    private var activeSession: ASWebAuthenticationSession?

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        if let keyWindow = scenes.flatMap({ $0.windows }).first(where: { $0.isKeyWindow }) {
            return keyWindow
        }
        if let firstWindow = scenes.flatMap({ $0.windows }).first {
            return firstWindow
        }
        return ASPresentationAnchor()
    }

    public func startWebSignIn() async throws -> String? {
        try await withCheckedThrowingContinuation { continuation in
            let session = ASWebAuthenticationSession(
                url: XPElevatorLinks.loginURL,
                callbackURLScheme: XPElevatorLinks.callbackScheme
            ) { callbackURL, error in
                if let error = error {
                    continuation.resume(throwing: error)
                    return
                }
                guard let url = callbackURL else {
                    continuation.resume(returning: nil)
                    return
                }
                continuation.resume(returning: Self.extractToken(from: url))
            }
            session.presentationContextProvider = self
            session.prefersEphemeralWebBrowserSession = false
            self.activeSession = session
            session.start()
        }
    }

    public static func extractToken(from callbackURL: URL) -> String? {
        if let components = URLComponents(url: callbackURL, resolvingAgainstBaseURL: false),
           let token = components.queryItems?.first(where: { $0.name == "token" })?.value,
           !token.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return token.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        if let fragment = callbackURL.fragment {
            for pair in fragment.split(separator: "&") {
                let kv = pair.split(separator: "=", maxSplits: 1)
                if kv.count == 2 && kv[0] == "token" {
                    let value = String(kv[1]).trimmingCharacters(in: .whitespacesAndNewlines)
                    if !value.isEmpty { return value }
                }
            }
        }
        return nil
    }
}

public struct SafariWebView: UIViewControllerRepresentable {
    public let url: URL

    public init(url: URL) {
        self.url = url
    }

    public func makeUIViewController(context: Context) -> SFSafariViewController {
        let controller = SFSafariViewController(url: url)
        controller.preferredBarTintColor = UIColor(red: 15/255, green: 16/255, blue: 43/255, alpha: 1)
        controller.preferredControlTintColor = UIColor(red: 34/255, green: 211/255, blue: 238/255, alpha: 1)
        return controller
    }

    public func updateUIViewController(_ uiViewController: SFSafariViewController, context: Context) {}
}

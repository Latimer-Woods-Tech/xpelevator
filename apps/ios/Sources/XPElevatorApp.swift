import SwiftUI

@main
struct XPElevatorApp: App {
    @StateObject private var appState = ElevatorAppState()

    var body: some Scene {
        WindowGroup {
            Group {
                if appState.isAuthenticated {
                    ElevatorShaftView(appState: appState)
                } else {
                    SignInView(appState: appState)
                }
            }
            .preferredColorScheme(.dark)
            .task {
                await appState.bootstrap()
            }
            .onOpenURL { url in
                if let token = WebSignInCoordinator.extractToken(from: url) {
                    Task {
                        await appState.signInWithPastedToken(token)
                    }
                }
            }
        }
    }
}

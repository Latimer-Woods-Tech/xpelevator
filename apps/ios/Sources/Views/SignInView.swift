import SwiftUI
import UIKit

public struct SignInView: View {
    @ObservedObject var appState: ElevatorAppState

    @State private var tokenInput = ""
    @State private var activeWebSheetURL: IdentifiableURL?

    public init(appState: ElevatorAppState) {
        self.appState = appState
    }

    public var body: some View {
        ZStack {
            XPElevatorTheme.shaftBackgroundGradient
                .ignoresSafeArea()

            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    headerCard

                    if let notice = appState.authErrorNotice ?? appState.errorBanner {
                        noticeCard(notice)
                    }

                    webSignInCard
                    tokenHandoffCard
                    legalLinksRow
                }
                .padding(20)
            }
        }
        .sheet(item: $activeWebSheetURL) { item in
            SafariWebView(url: item.url)
                .ignoresSafeArea()
        }
    }

    private var headerCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 12) {
                ZStack {
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .fill(XPElevatorTheme.ascentGradient)
                        .frame(width: 48, height: 48)
                    Image(systemName: "arrow.up.forward.app.fill")
                        .font(.system(size: 22, weight: .bold))
                        .foregroundColor(XPElevatorTheme.deepIndigo)
                }

                VStack(alignment: .leading, spacing: 2) {
                    Text("XPELEVATOR")
                        .font(.system(size: 13, weight: .bold, design: .monospaced))
                        .tracking(2.4)
                        .foregroundStyle(XPElevatorTheme.ascentGradient)
                    Text("Floor Pass & Ascent")
                        .font(.title2.bold())
                        .foregroundColor(XPElevatorTheme.textPrimary)
                }
            }

            Text("Sign in with your xpelevator.com account to ride your XP floor stack, track completed customer simulations, and review your scoring momentum.")
                .font(.subheadline)
                .foregroundColor(XPElevatorTheme.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(XPElevatorTheme.shaftSurface)
        .overlay(
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .stroke(XPElevatorTheme.borderIndigo, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
    }

    private func noticeCard(_ message: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "exclamationmark.shield.fill")
                .foregroundColor(XPElevatorTheme.alertCoral)
                .padding(.top, 2)
            Text(message)
                .font(.footnote.weight(.medium))
                .foregroundColor(XPElevatorTheme.textPrimary)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(XPElevatorTheme.alertCoral.opacity(0.14))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(XPElevatorTheme.alertCoral.opacity(0.45), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    private var webSignInCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("01 · WEB SIGN-IN")
                .font(.system(size: 11, weight: .bold, design: .monospaced))
                .tracking(1.6)
                .foregroundColor(XPElevatorTheme.electricCyan)

            Text("Authenticate at xpelevator.com/login and exchange your active session for a scoped mobile Bearer token.")
                .font(.footnote)
                .foregroundColor(XPElevatorTheme.textSecondary)

            Button {
                Task { await appState.signInWithWebSession() }
            } label: {
                HStack {
                    Image(systemName: "safari.fill")
                    Text(appState.isLoading ? "Connecting…" : "Sign In with xpelevator.com")
                        .fontWeight(.semibold)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 14)
                .background(XPElevatorTheme.ascentGradient)
                .foregroundColor(XPElevatorTheme.deepIndigo)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            .disabled(appState.isLoading)

            Button {
                activeWebSheetURL = IdentifiableURL(url: XPElevatorLinks.loginURL)
            } label: {
                HStack {
                    Image(systemName: "rectangle.portrait.and.arrow.right")
                    Text("Open xpelevator.com/login in In-App Safari")
                }
                .font(.footnote.weight(.semibold))
                .frame(maxWidth: .infinity)
                .padding(.vertical, 11)
                .background(XPElevatorTheme.cardSurface)
                .foregroundColor(XPElevatorTheme.textPrimary)
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .stroke(XPElevatorTheme.borderIndigo, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
        }
        .padding(18)
        .background(XPElevatorTheme.shaftSurface)
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .stroke(XPElevatorTheme.borderIndigo, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    private var tokenHandoffCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("02 · BEARER TOKEN HANDOFF")
                .font(.system(size: 11, weight: .bold, design: .monospaced))
                .tracking(1.6)
                .foregroundColor(XPElevatorTheme.electricViolet)

            Text("Already minted a mobile token from POST /api/mobile/auth/token? Paste it below to store in your device Keychain.")
                .font(.footnote)
                .foregroundColor(XPElevatorTheme.textSecondary)

            SecureField("Paste Bearer JWT token", text: $tokenInput)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .font(.system(size: 14, design: .monospaced))
                .padding(12)
                .background(XPElevatorTheme.deepIndigo)
                .foregroundColor(XPElevatorTheme.textPrimary)
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .stroke(XPElevatorTheme.borderIndigo, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))

            HStack(spacing: 10) {
                Button {
                    if let pasted = UIPasteboard.general.string {
                        tokenInput = pasted.trimmingCharacters(in: .whitespacesAndNewlines)
                    }
                } label: {
                    Label("Paste", systemImage: "doc.on.clipboard")
                        .font(.footnote.weight(.semibold))
                        .padding(.horizontal, 14)
                        .padding(.vertical, 12)
                        .background(XPElevatorTheme.cardSurface)
                        .foregroundColor(XPElevatorTheme.textPrimary)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                }

                Button {
                    Task { await appState.signInWithPastedToken(tokenInput) }
                } label: {
                    Text(appState.isLoading ? "Verifying…" : "Enter Lobby")
                        .font(.footnote.weight(.bold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                        .background(XPElevatorTheme.electricViolet)
                        .foregroundColor(.white)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
                .disabled(appState.isLoading)
            }
        }
        .padding(18)
        .background(XPElevatorTheme.shaftSurface)
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .stroke(XPElevatorTheme.borderIndigo, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    private var legalLinksRow: some View {
        HStack(spacing: 18) {
            Button("Privacy") {
                activeWebSheetURL = IdentifiableURL(url: XPElevatorLinks.privacyURL)
            }
            Text("·").foregroundColor(XPElevatorTheme.textMuted)
            Button("Terms") {
                activeWebSheetURL = IdentifiableURL(url: XPElevatorLinks.termsURL)
            }
            Text("·").foregroundColor(XPElevatorTheme.textMuted)
            Button("Account") {
                activeWebSheetURL = IdentifiableURL(url: XPElevatorLinks.accountURL)
            }
        }
        .font(.footnote.weight(.medium))
        .foregroundColor(XPElevatorTheme.electricCyan)
        .frame(maxWidth: .infinity)
        .padding(.top, 4)
    }
}

public struct IdentifiableURL: Identifiable {
    public let id = UUID()
    public let url: URL

    public init(url: URL) {
        self.url = url
    }
}

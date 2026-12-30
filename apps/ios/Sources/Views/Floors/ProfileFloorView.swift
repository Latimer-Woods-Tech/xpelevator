import SwiftUI

public struct ProfileFloorView: View {
    @ObservedObject var appState: ElevatorAppState
    @State private var activeSheetURL: IdentifiableURL?
    @State private var showDeleteConfirm = false

    public init(appState: ElevatorAppState) {
        self.appState = appState
    }

    public var body: some View {
        let user = appState.profile?.user
        let org = appState.profile?.org

        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 12) {
                Text("FLOOR 03 · OPERATOR & MEMBER PASS")
                    .font(.system(size: 11, weight: .bold, design: .monospaced))
                    .tracking(1.6)
                    .foregroundColor(XPElevatorTheme.electricCyan)

                HStack(alignment: .center, spacing: 14) {
                    ZStack {
                        Circle()
                            .fill(XPElevatorTheme.ascentGradient)
                            .frame(width: 52, height: 52)
                        Text(initials(for: user?.name ?? user?.email))
                            .font(.headline.bold())
                            .foregroundColor(XPElevatorTheme.deepIndigo)
                    }

                    VStack(alignment: .leading, spacing: 3) {
                        Text(user?.name ?? "XPElevator Member")
                            .font(.headline)
                            .foregroundColor(XPElevatorTheme.textPrimary)
                        if let email = user?.email {
                            Text(email)
                                .font(.footnote)
                                .foregroundColor(XPElevatorTheme.textSecondary)
                        }
                        Text("ROLE · \(user?.role ?? "MEMBER")")
                            .font(.system(size: 10, weight: .bold, design: .monospaced))
                            .foregroundColor(XPElevatorTheme.electricCyan)
                    }
                }
            }
            .padding(18)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(XPElevatorTheme.shaftSurface)
            .overlay(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .stroke(XPElevatorTheme.borderIndigo, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))

            orgCard(org: org)
            linksCard

            Button(role: .destructive) {
                appState.signOut()
            } label: {
                HStack {
                    Image(systemName: "rectangle.portrait.and.arrow.right")
                    Text("Sign Out & Clear Keychain")
                        .fontWeight(.semibold)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 14)
                .background(XPElevatorTheme.alertCoral.opacity(0.15))
                .foregroundColor(XPElevatorTheme.alertCoral)
                .overlay(
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .stroke(XPElevatorTheme.alertCoral.opacity(0.45), lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            }

            Button(role: .destructive) {
                showDeleteConfirm = true
            } label: {
                HStack {
                    Image(systemName: "trash.fill")
                    Text(appState.isLoading ? "Deleting Account…" : "Delete Account & Data")
                        .fontWeight(.semibold)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 13)
                .background(Color.red.opacity(0.12))
                .foregroundColor(XPElevatorTheme.alertCoral)
                .overlay(
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .stroke(XPElevatorTheme.alertCoral.opacity(0.35), lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            .disabled(appState.isLoading)
        }
        .alert("Delete Account & Practice Data?", isPresented: $showDeleteConfirm) {
            Button("Cancel", role: .cancel) {}
            Button("Permanently Delete", role: .destructive) {
                Task { await appState.deleteAccount() }
            }
        } message: {
            Text("This permanently erases your XPElevator profile, simulation sessions, transcripts, scores, and readiness certificates. This cannot be undone.")
        }
        .sheet(item: $activeSheetURL) { item in
            SafariWebView(url: item.url)
                .ignoresSafeArea()
        }
    }

    private func orgCard(org: MobileOrg?) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("ORGANIZATION")
                .font(.system(size: 10, weight: .bold, design: .monospaced))
                .tracking(1.4)
                .foregroundColor(XPElevatorTheme.textMuted)

            if let org = org {
                Text(org.name ?? org.slug ?? "Assigned Workspace")
                    .font(.subheadline.bold())
                    .foregroundColor(XPElevatorTheme.textPrimary)
                Text("Plan: \(org.plan)")
                    .font(.caption)
                    .foregroundColor(XPElevatorTheme.electricCyan)
            } else {
                Text("Personal Practice Seat")
                    .font(.subheadline.bold())
                    .foregroundColor(XPElevatorTheme.textPrimary)
                Text("No organization workspace linked")
                    .font(.caption)
                    .foregroundColor(XPElevatorTheme.textSecondary)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(XPElevatorTheme.cardSurface)
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(XPElevatorTheme.borderIndigo, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private var linksCard: some View {
        VStack(spacing: 0) {
            linkButton(title: "Account & Pass Settings", url: XPElevatorLinks.accountURL, icon: "person.badge.key.fill")
            Divider().background(XPElevatorTheme.borderIndigo)
            linkButton(title: "Privacy Policy", url: XPElevatorLinks.privacyURL, icon: "hand.raised.fill")
            Divider().background(XPElevatorTheme.borderIndigo)
            linkButton(title: "Terms of Service", url: XPElevatorLinks.termsURL, icon: "doc.text.fill")
        }
        .background(XPElevatorTheme.shaftSurface)
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(XPElevatorTheme.borderIndigo, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private func linkButton(title: String, url: URL, icon: String) -> some View {
        Button {
            activeSheetURL = IdentifiableURL(url: url)
        } label: {
            HStack {
                Image(systemName: icon)
                    .foregroundColor(XPElevatorTheme.electricCyan)
                    .frame(width: 24)
                Text(title)
                    .font(.subheadline.weight(.medium))
                    .foregroundColor(XPElevatorTheme.textPrimary)
                Spacer()
                Image(systemName: "arrow.up.right")
                    .font(.caption.bold())
                    .foregroundColor(XPElevatorTheme.textMuted)
            }
            .padding(14)
        }
    }

    private func initials(for input: String?) -> String {
        guard let input = input?.trimmingCharacters(in: .whitespacesAndNewlines), !input.isEmpty else {
            return "XP"
        }
        let parts = input.split(separator: " ")
        if parts.count >= 2 {
            return "\(parts[0].prefix(1))\(parts[1].prefix(1))".uppercased()
        }
        return String(input.prefix(2)).uppercased()
    }
}

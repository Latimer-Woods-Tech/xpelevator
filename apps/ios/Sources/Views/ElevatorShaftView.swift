import SwiftUI

public struct ElevatorShaftView: View {
    @ObservedObject var appState: ElevatorAppState

    public init(appState: ElevatorAppState) {
        self.appState = appState
    }

    public var body: some View {
        ZStack {
            XPElevatorTheme.shaftBackgroundGradient
                .ignoresSafeArea()

            VStack(spacing: 0) {
                topBar

                HStack(alignment: .top, spacing: 14) {
                    verticalFloorRail
                    activeFloorContent
                }
                .padding(.horizontal, 16)
                .padding(.top, 10)
            }
        }
    }

    private var topBar: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text("XPELEVATOR")
                    .font(.system(size: 12, weight: .bold, design: .monospaced))
                    .tracking(2.2)
                    .foregroundStyle(XPElevatorTheme.ascentGradient)
                Text("\(appState.selectedFloor.floorCode) · \(appState.selectedFloor.title)")
                    .font(.headline.bold())
                    .foregroundColor(XPElevatorTheme.textPrimary)
            }

            Spacer()

            Button {
                Task { await appState.refreshProfile() }
            } label: {
                Image(systemName: appState.isLoading ? "arrow.triangle.2.circlepath.circle.fill" : "arrow.clockwise")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundColor(XPElevatorTheme.electricCyan)
                    .padding(10)
                    .background(XPElevatorTheme.shaftSurface)
                    .clipShape(Circle())
            }
            .disabled(appState.isLoading)
            .accessibilityLabel("Refresh profile")
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }

    private var verticalFloorRail: some View {
        VStack(spacing: 12) {
            ForEach(ElevatorFloor.allCases.reversed()) { floor in
                let isSelected = appState.selectedFloor == floor
                Button {
                    appState.selectFloor(floor)
                } label: {
                    VStack(spacing: 6) {
                        Text(floor.floorCode)
                            .font(XPElevatorTheme.geometricNumeralFont(size: 16))
                            .foregroundColor(isSelected ? XPElevatorTheme.deepIndigo : XPElevatorTheme.textPrimary)
                        Image(systemName: floor.systemImage)
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundColor(isSelected ? XPElevatorTheme.deepIndigo : XPElevatorTheme.electricCyan)
                        Text(floor.title.uppercased())
                            .font(.system(size: 9, weight: .bold, design: .monospaced))
                            .foregroundColor(isSelected ? XPElevatorTheme.deepIndigo : XPElevatorTheme.textMuted)
                    }
                    .frame(width: 62, height: 76)
                    .background(
                        isSelected
                            ? AnyShapeStyle(XPElevatorTheme.ascentGradient)
                            : AnyShapeStyle(XPElevatorTheme.shaftSurface)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .stroke(isSelected ? Color.clear : XPElevatorTheme.borderIndigo, lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                }
                .accessibilityLabel("Floor \(floor.rawValue): \(floor.title)")
            }

            Spacer()
        }
        .padding(.vertical, 6)
    }

    private var activeFloorContent: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if let banner = appState.errorBanner {
                    Text(banner)
                        .font(.footnote.weight(.medium))
                        .foregroundColor(XPElevatorTheme.textPrimary)
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(XPElevatorTheme.alertCoral.opacity(0.16))
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                }

                switch appState.selectedFloor {
                case .lobby:
                    LobbyFloorView(appState: appState)
                case .quests:
                    QuestsFloorView(appState: appState)
                case .profile:
                    ProfileFloorView(appState: appState)
                }
            }
            .padding(.bottom, 28)
        }
    }
}

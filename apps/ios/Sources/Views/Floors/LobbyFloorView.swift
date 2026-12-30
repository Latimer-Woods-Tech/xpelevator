import SwiftUI

public struct LobbyFloorView: View {
    @ObservedObject var appState: ElevatorAppState
    @State private var simulatorSheetURL: IdentifiableURL?
    @State private var isShowingNativeRehearsal = false

    public init(appState: ElevatorAppState) {
        self.appState = appState
    }

    public var body: some View {
        let xp = appState.profile?.xp
        let progress = appState.floorProgress

        VStack(alignment: .leading, spacing: 18) {
            floorHeroCard(progress: progress, level: xp?.level ?? progress.floorNumber, totalXp: xp?.totalXp ?? 0)
            metricsGrid(xp: xp)
            launchPracticeCard
        }
        .fullScreenCover(isPresented: $isShowingNativeRehearsal) {
            NativeRehearsalView()
        }
        .sheet(item: $simulatorSheetURL) { item in
            SafariWebView(url: item.url)
                .ignoresSafeArea()
        }
    }

    private func floorHeroCard(progress: FloorProgress, level: Int, totalXp: Int) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("CURRENT ELEVATION")
                        .font(.system(size: 11, weight: .bold, design: .monospaced))
                        .tracking(1.6)
                        .foregroundColor(XPElevatorTheme.electricCyan)
                    Text(progress.tierLabel)
                        .font(.title3.bold())
                        .foregroundColor(XPElevatorTheme.textPrimary)
                }

                Spacer()

                VStack(alignment: .trailing, spacing: 2) {
                    Text("LEVEL")
                        .font(.system(size: 10, weight: .bold, design: .monospaced))
                        .tracking(1.4)
                        .foregroundColor(XPElevatorTheme.textMuted)
                    Text(String(format: "%02d", level))
                        .font(XPElevatorTheme.geometricNumeralFont(size: 46))
                        .foregroundStyle(XPElevatorTheme.ascentGradient)
                }
            }

            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("\(totalXp) XP TOTAL")
                        .font(XPElevatorTheme.geometricNumeralFont(size: 15))
                        .foregroundColor(XPElevatorTheme.textPrimary)
                    Spacer()
                    Text("\(progress.xpToNextFloor) XP to Floor \(level + 1)")
                        .font(.caption.weight(.medium))
                        .foregroundColor(XPElevatorTheme.textSecondary)
                }

                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        Capsule()
                            .fill(XPElevatorTheme.deepIndigo)
                            .frame(height: 10)
                        Capsule()
                            .fill(XPElevatorTheme.ascentGradient)
                            .frame(width: max(12, geo.size.width * progress.progressFraction), height: 10)
                    }
                }
                .frame(height: 10)
            }
        }
        .padding(20)
        .background(XPElevatorTheme.shaftSurface)
        .overlay(
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .stroke(XPElevatorTheme.borderIndigo, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
    }

    private func metricsGrid(xp: MobileXpSummary?) -> some View {
        let completed = xp?.completedSessions ?? 0
        let total = xp?.totalSessions ?? 0
        let scoreText: String
        if let avg = xp?.averageScore {
            scoreText = String(format: "%.1f", avg)
        } else {
            scoreText = "—"
        }

        return HStack(spacing: 12) {
            metricTile(title: "COMPLETED", value: "\(completed)", footnote: "of \(total) runs")
            metricTile(title: "AVG SCORE", value: scoreText, footnote: "out of 10.0")
        }
    }

    private func metricTile(title: String, value: String, footnote: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.system(size: 10, weight: .bold, design: .monospaced))
                .tracking(1.4)
                .foregroundColor(XPElevatorTheme.textMuted)
            Text(value)
                .font(XPElevatorTheme.geometricNumeralFont(size: 32))
                .foregroundColor(XPElevatorTheme.textPrimary)
            Text(footnote)
                .font(.caption)
                .foregroundColor(XPElevatorTheme.textSecondary)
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

    private var launchPracticeCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("SIMULATOR DISPATCH")
                .font(.system(size: 11, weight: .bold, design: .monospaced))
                .tracking(1.5)
                .foregroundColor(XPElevatorTheme.electricViolet)

            Text("Run a 3-turn native customer drill right here with haptic breath pacing and instant rubric scoring, or open the full web console.")
                .font(.footnote)
                .foregroundColor(XPElevatorTheme.textSecondary)

            Button {
                isShowingNativeRehearsal = true
            } label: {
                HStack {
                    Image(systemName: "waveform.path.ecg")
                    Text("Start Native 60s Drill")
                        .fontWeight(.semibold)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 13)
                .background(XPElevatorTheme.ascentGradient)
                .foregroundColor(XPElevatorTheme.deepIndigo)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            }

            Button {
                if let url = URL(string: "https://xpelevator.com/simulate") {
                    simulatorSheetURL = IdentifiableURL(url: url)
                }
            } label: {
                HStack {
                    Image(systemName: "safari")
                    Text("Open Full Web Console")
                        .fontWeight(.semibold)
                }
                .font(.footnote)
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
}

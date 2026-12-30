import SwiftUI

public struct QuestsFloorView: View {
    @ObservedObject var appState: ElevatorAppState

    public init(appState: ElevatorAppState) {
        self.appState = appState
    }

    public var body: some View {
        let xp = appState.profile?.xp
        let completed = xp?.completedSessions ?? 0
        let totalXp = xp?.totalXp ?? 0
        let avgScore = xp?.averageScore ?? 0

        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 6) {
                Text("FLOOR 02 · PRACTICE MILESTONES")
                    .font(.system(size: 11, weight: .bold, design: .monospaced))
                    .tracking(1.6)
                    .foregroundColor(XPElevatorTheme.electricCyan)
                Text("Ascent Milestones")
                    .font(.title3.bold())
                    .foregroundColor(XPElevatorTheme.textPrimary)
                Text("Every completed simulated customer session advances your floor standing and scoring rubric mastery.")
                    .font(.footnote)
                    .foregroundColor(XPElevatorTheme.textSecondary)
            }

            questRow(
                number: "01",
                title: "First Ascent",
                detail: "Complete 1 simulated customer conversation",
                progressText: "\(min(completed, 1)) / 1",
                unlocked: completed >= 1
            )

            questRow(
                number: "02",
                title: "Steady Cadence",
                detail: "Reach 500 total XP to unlock Floor 02",
                progressText: "\(min(totalXp, 500)) / 500 XP",
                unlocked: totalXp >= 500
            )

            questRow(
                number: "03",
                title: "Craft Precision",
                detail: "Maintain an average scoring engine rating of 7.5+",
                progressText: avgScore > 0 ? String(format: "%.1f / 7.5", avgScore) : "0.0 / 7.5",
                unlocked: avgScore >= 7.5
            )

            questRow(
                number: "04",
                title: "Executive Deck",
                detail: "Complete 10 scored practice sessions",
                progressText: "\(min(completed, 10)) / 10",
                unlocked: completed >= 10
            )
        }
    }

    private func questRow(
        number: String,
        title: String,
        detail: String,
        progressText: String,
        unlocked: Bool
    ) -> some View {
        HStack(spacing: 14) {
            Text(number)
                .font(XPElevatorTheme.geometricNumeralFont(size: 20))
                .foregroundColor(unlocked ? XPElevatorTheme.deepIndigo : XPElevatorTheme.electricCyan)
                .frame(width: 44, height: 44)
                .background(
                    unlocked
                        ? AnyShapeStyle(XPElevatorTheme.ascentGradient)
                        : AnyShapeStyle(XPElevatorTheme.deepIndigo)
                )
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))

            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(.subheadline.bold())
                    .foregroundColor(XPElevatorTheme.textPrimary)
                Text(detail)
                    .font(.caption)
                    .foregroundColor(XPElevatorTheme.textSecondary)
            }

            Spacer()

            Text(progressText)
                .font(.system(size: 11, weight: .bold, design: .monospaced))
                .foregroundColor(unlocked ? XPElevatorTheme.electricCyan : XPElevatorTheme.textMuted)
        }
        .padding(14)
        .background(XPElevatorTheme.shaftSurface)
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(unlocked ? XPElevatorTheme.electricCyan.opacity(0.6) : XPElevatorTheme.borderIndigo, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

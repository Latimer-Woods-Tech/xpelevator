import Combine
import SwiftUI

public struct ThresholdBreathView: View {
    public let scenarioLabel: String
    public let customerName: String
    public let onComplete: () -> Void

    @State private var elapsedSeconds: Double = 0.0
    @State private var lastPhase: ThresholdBreathPhase = .inhale
    @State private var didComplete = false
    @State private var hapticTicker: HapticTicker?

    private let timer = Timer.publish(every: 0.1, on: .main, in: .common).autoconnect()

    public init(
        scenarioLabel: String,
        customerName: String,
        onComplete: @escaping () -> Void
    ) {
        self.scenarioLabel = scenarioLabel
        self.customerName = customerName
        self.onComplete = onComplete
    }

    private var currentPhase: ThresholdBreathPhase {
        ThresholdBreathPhase.phase(at: elapsedSeconds)
    }

    private var progress: Double {
        ThresholdBreathPhase.progress(at: elapsedSeconds)
    }

    private var remainingSeconds: Int {
        Int(ceil(max(0.0, ThresholdBreathPhase.totalDuration - elapsedSeconds)))
    }

    private var orbScale: CGFloat {
        switch currentPhase {
        case .inhale:
            let local = min(max(elapsedSeconds / 4.0, 0.0), 1.0)
            return 0.62 + CGFloat(local) * 0.38
        case .hold:
            return 1.0
        case .exhale:
            let local = min(max((elapsedSeconds - 6.0) / 4.0, 0.0), 1.0)
            return 1.0 - CGFloat(local) * 0.38
        case .complete:
            return 0.62
        }
    }

    public var body: some View {
        VStack(spacing: 26) {
            VStack(spacing: 6) {
                Text("THRESHOLD BREATH · 4 · 2 · 4")
                    .font(.system(size: 11, weight: .bold, design: .monospaced))
                    .tracking(1.8)
                    .foregroundColor(XPElevatorTheme.electricCyan)

                Text(scenarioLabel)
                    .font(.title3.bold())
                    .foregroundColor(XPElevatorTheme.textPrimary)

                Text("Stepping into the room with \(customerName)")
                    .font(.footnote)
                    .foregroundColor(XPElevatorTheme.textSecondary)
            }

            Spacer(minLength: 8)

            ZStack {
                Circle()
                    .stroke(XPElevatorTheme.borderIndigo, lineWidth: 6)
                    .frame(width: 210, height: 210)

                Circle()
                    .trim(from: 0, to: CGFloat(progress))
                    .stroke(
                        XPElevatorTheme.ascentGradient,
                        style: StrokeStyle(lineWidth: 6, lineCap: .round)
                    )
                    .rotationEffect(.degrees(-90))
                    .frame(width: 210, height: 210)

                Circle()
                    .fill(XPElevatorTheme.ascentGradient)
                    .opacity(0.24)
                    .frame(width: 176, height: 176)
                    .scaleEffect(orbScale)
                    .animation(.easeInOut(duration: 0.25), value: orbScale)

                VStack(spacing: 6) {
                    Text(currentPhase.title.uppercased())
                        .font(.system(size: 13, weight: .bold, design: .monospaced))
                        .tracking(2.0)
                        .foregroundColor(XPElevatorTheme.electricCyan)

                    Text("\(remainingSeconds)s")
                        .font(XPElevatorTheme.geometricNumeralFont(size: 42))
                        .foregroundColor(XPElevatorTheme.textPrimary)
                }
            }

            VStack(spacing: 8) {
                Text(currentPhase.guidance)
                    .font(.subheadline.weight(.semibold))
                    .foregroundColor(XPElevatorTheme.textPrimary)

                Text("4s Inhale · 2s Hold · 4s Exhale")
                    .font(.caption.monospaced())
                    .foregroundColor(XPElevatorTheme.textMuted)
            }

            Spacer(minLength: 8)

            Button {
                completeBreath()
            } label: {
                Text("Skip Breath")
                    .font(.subheadline.weight(.semibold))
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 13)
                    .background(XPElevatorTheme.cardSurface)
                    .foregroundColor(XPElevatorTheme.textPrimary)
                    .overlay(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .stroke(XPElevatorTheme.borderIndigo, lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
        }
        .padding(24)
        .onAppear {
            let ticker = HapticTicker()
            hapticTicker = ticker
            ticker.playBreathPulse(intensity: 0.45, sharpness: 0.25)
        }
        .onReceive(timer) { _ in
            guard !didComplete else { return }
            elapsedSeconds += 0.1
            let nextPhase = ThresholdBreathPhase.phase(at: elapsedSeconds)
            if nextPhase != lastPhase {
                lastPhase = nextPhase
                triggerHaptic(for: nextPhase)
                if nextPhase == .complete {
                    completeBreath()
                }
            }
        }
    }

    private func triggerHaptic(for phase: ThresholdBreathPhase) {
        switch phase {
        case .inhale:
            hapticTicker?.playBreathPulse(intensity: 0.45, sharpness: 0.25)
        case .hold:
            hapticTicker?.playBreathPulse(intensity: 0.35, sharpness: 0.15)
        case .exhale:
            hapticTicker?.playBreathPulse(intensity: 0.55, sharpness: 0.3)
        case .complete:
            hapticTicker?.playBreathPulse(intensity: 0.75, sharpness: 0.65)
        }
    }

    private func completeBreath() {
        guard !didComplete else { return }
        didComplete = true
        onComplete()
    }
}

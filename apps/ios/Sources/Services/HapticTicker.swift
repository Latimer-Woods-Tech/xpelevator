import CoreHaptics
import UIKit

@MainActor
public final class HapticTicker {
    private var engine: CHHapticEngine?

    public init() {
        prepareEngineIfSupported()
    }

    private func prepareEngineIfSupported() {
        guard CHHapticEngine.capabilitiesForHardware().supportsHaptics else { return }
        do {
            let hapticEngine = try CHHapticEngine()
            hapticEngine.playsHapticsOnly = true
            try hapticEngine.start()
            self.engine = hapticEngine
        } catch {
            self.engine = nil
        }
    }

    public func playFloorTick() {
        if let engine = engine, CHHapticEngine.capabilitiesForHardware().supportsHaptics {
            do {
                let intensity = CHHapticEventParameter(parameterID: .hapticIntensity, value: 0.65)
                let sharpness = CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.8)
                let event = CHHapticEvent(
                    eventType: .hapticTransient,
                    parameters: [intensity, sharpness],
                    relativeTime: 0
                )
                let pattern = try CHHapticPattern(events: [event], parameters: [])
                let player = try engine.makePlayer(with: pattern)
                try engine.start()
                try player.start(atTime: 0)
                return
            } catch {
                // Fall back to UIImpactFeedbackGenerator below.
            }
        }

        let generator = UIImpactFeedbackGenerator(style: .rigid)
        generator.prepare()
        generator.impactOccurred(intensity: 0.7)
    }
}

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

    public func playBreathPulse(intensity: Float, sharpness: Float) {
        let clampedIntensity = min(max(intensity, 0.0), 1.0)
        let clampedSharpness = min(max(sharpness, 0.0), 1.0)

        if let engine = engine, CHHapticEngine.capabilitiesForHardware().supportsHaptics {
            do {
                let intensityParam = CHHapticEventParameter(parameterID: .hapticIntensity, value: clampedIntensity)
                let sharpnessParam = CHHapticEventParameter(parameterID: .hapticSharpness, value: clampedSharpness)
                let event = CHHapticEvent(
                    eventType: .hapticContinuous,
                    parameters: [intensityParam, sharpnessParam],
                    relativeTime: 0,
                    duration: 0.28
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

        let generator = UIImpactFeedbackGenerator(style: .soft)
        generator.prepare()
        generator.impactOccurred(intensity: CGFloat(clampedIntensity))
    }
}

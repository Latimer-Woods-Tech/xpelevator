import Foundation

public struct SandboxScenarioPreset: Identifiable, Equatable {
    public let id: String
    public let shortLabel: String
    public let label: String
    public let badge: String
    public let customerName: String
    public let customerRole: String
    public let context: String
    public let openingLine: String

    public init(
        id: String,
        shortLabel: String,
        label: String,
        badge: String,
        customerName: String,
        customerRole: String,
        context: String,
        openingLine: String
    ) {
        self.id = id
        self.shortLabel = shortLabel
        self.label = label
        self.badge = badge
        self.customerName = customerName
        self.customerRole = customerRole
        self.context = context
        self.openingLine = openingLine
    }

    public static let allPresets: [SandboxScenarioPreset] = [
        SandboxScenarioPreset(
            id: "angry-churn",
            shortLabel: "Angry Churn",
            label: "Angry Churn Save",
            badge: "Retention",
            customerName: "Marcus Vance",
            customerRole: "Operations Director · 14-month account",
            context: "Two missed SLAs in three weeks. He called to cancel before renewal.",
            openingLine: "Save the apology script. Two outages in three weeks cost my team half a day. Just send me the cancellation form and let us end this cleanly."
        ),
        SandboxScenarioPreset(
            id: "price-shock",
            shortLabel: "Price Shock",
            label: "Price Shock Objection",
            badge: "Sales",
            customerName: "Elena Brooks",
            customerRole: "VP of Sales · 40-seat evaluation",
            context: "She likes the demo, but her CFO pushed back on the annual quote.",
            openingLine: "I like what I saw, honestly, but your quote is nearly double what our current vendor charges. My CFO is going to laugh me out of the room if I bring this in."
        ),
        SandboxScenarioPreset(
            id: "skeptical-client",
            shortLabel: "Skeptical Client",
            label: "Skeptical New Client",
            badge: "Practitioner",
            customerName: "Dana Ortiz",
            customerRole: "First-time coaching client",
            context: "Burned by two past programs. Unsure if this work is worth her time.",
            openingLine: "I am going to be blunt with you—I have paid for two coaches before and got a binder of clichés. Why is sitting here with you going to be any different?"
        )
    ]
}

public struct SandboxMessage: Identifiable, Codable, Equatable {
    public let id: UUID
    public let role: String
    public let content: String

    private enum CodingKeys: String, CodingKey {
        case role
        case content
    }

    public init(id: UUID = UUID(), role: String, content: String) {
        self.id = id
        self.role = role
        self.content = content
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.id = UUID()
        self.role = try container.decode(String.self, forKey: .role)
        self.content = try container.decode(String.self, forKey: .content)
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(role, forKey: .role)
        try container.encode(content, forKey: .content)
    }

    public static func == (lhs: SandboxMessage, rhs: SandboxMessage) -> Bool {
        lhs.role == rhs.role && lhs.content == rhs.content
    }
}

public struct SandboxTurnRequest: Codable, Equatable {
    public let scenarioId: String
    public let message: String
    public let history: [SandboxMessage]

    public init(scenarioId: String, message: String, history: [SandboxMessage]) {
        self.scenarioId = scenarioId
        self.message = message
        self.history = history
    }
}

public struct SandboxCriterionScore: Identifiable, Codable, Equatable {
    public let id: String
    public let label: String
    public let weight: Int
    public let score: Double
    public let feedback: String

    public init(id: String, label: String, weight: Int, score: Double, feedback: String) {
        self.id = id
        self.label = label
        self.weight = weight
        self.score = score
        self.feedback = feedback
    }
}

public struct SandboxScorecard: Codable, Equatable {
    public let scenarioId: String
    public let overallScore: Double
    public let criteriaScores: [SandboxCriterionScore]
    public let turningPointQuote: String
    public let nextStepTip: String
    public let shareText: String?

    public init(
        scenarioId: String,
        overallScore: Double,
        criteriaScores: [SandboxCriterionScore],
        turningPointQuote: String,
        nextStepTip: String,
        shareText: String? = nil
    ) {
        self.scenarioId = scenarioId
        self.overallScore = overallScore
        self.criteriaScores = criteriaScores
        self.turningPointQuote = turningPointQuote
        self.nextStepTip = nextStepTip
        self.shareText = shareText
    }
}

public struct SandboxTurnResponse: Codable, Equatable {
    public let scenarioId: String
    public let turn: Int
    public let maxTurns: Int
    public let done: Bool
    public let reply: String
    public let scorecard: SandboxScorecard?

    public init(
        scenarioId: String,
        turn: Int,
        maxTurns: Int,
        done: Bool,
        reply: String,
        scorecard: SandboxScorecard? = nil
    ) {
        self.scenarioId = scenarioId
        self.turn = turn
        self.maxTurns = maxTurns
        self.done = done
        self.reply = reply
        self.scorecard = scorecard
    }
}

public enum ThresholdBreathPhase: Equatable {
    case inhale
    case hold
    case exhale
    case complete

    public static let totalDuration: Double = 10.0

    public static func phase(at elapsedSeconds: Double) -> ThresholdBreathPhase {
        let clamped = max(0.0, elapsedSeconds)
        if clamped < 4.0 {
            return .inhale
        } else if clamped < 6.0 {
            return .hold
        } else if clamped < 10.0 {
            return .exhale
        } else {
            return .complete
        }
    }

    public static func progress(at elapsedSeconds: Double) -> Double {
        let clamped = min(max(elapsedSeconds, 0.0), totalDuration)
        return clamped / totalDuration
    }

    public var title: String {
        switch self {
        case .inhale: return "Inhale"
        case .hold: return "Hold"
        case .exhale: return "Exhale"
        case .complete: return "Ready"
        }
    }

    public var guidance: String {
        switch self {
        case .inhale: return "Steady breath in for 4 seconds"
        case .hold: return "Hold calm posture for 2 seconds"
        case .exhale: return "Slow release for 4 seconds"
        case .complete: return "Entering the room"
        }
    }
}

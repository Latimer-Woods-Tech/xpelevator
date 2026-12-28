import Foundation

public struct MobileUser: Codable, Equatable {
    public let id: String
    public let email: String?
    public let name: String?
    public let role: String

    public init(id: String, email: String?, name: String?, role: String) {
        self.id = id
        self.email = email
        self.name = name
        self.role = role
    }
}

public struct MobileOrg: Codable, Equatable {
    public let id: String
    public let name: String?
    public let slug: String?
    public let plan: String

    public init(id: String, name: String?, slug: String?, plan: String) {
        self.id = id
        self.name = name
        self.slug = slug
        self.plan = plan
    }
}

public struct MobileXpSummary: Codable, Equatable {
    public let totalXp: Int
    public let level: Int
    public let completedSessions: Int
    public let totalSessions: Int
    public let averageScore: Double?
    public let lastSessionAt: String?

    public init(
        totalXp: Int,
        level: Int,
        completedSessions: Int,
        totalSessions: Int,
        averageScore: Double?,
        lastSessionAt: String?
    ) {
        self.totalXp = totalXp
        self.level = level
        self.completedSessions = completedSessions
        self.totalSessions = totalSessions
        self.averageScore = averageScore
        self.lastSessionAt = lastSessionAt
    }
}

public struct MobileMeResponse: Codable, Equatable {
    public let user: MobileUser
    public let org: MobileOrg?
    public let xp: MobileXpSummary

    public init(user: MobileUser, org: MobileOrg?, xp: MobileXpSummary) {
        self.user = user
        self.org = org
        self.xp = xp
    }
}

public struct MobileTokenExchangeUser: Codable, Equatable {
    public let id: String
    public let email: String?
    public let name: String?

    public init(id: String, email: String?, name: String?) {
        self.id = id
        self.email = email
        self.name = name
    }
}

public struct MobileTokenExchangeResponse: Codable, Equatable {
    public let token: String
    public let expiresAt: String
    public let user: MobileTokenExchangeUser

    public init(token: String, expiresAt: String, user: MobileTokenExchangeUser) {
        self.token = token
        self.expiresAt = expiresAt
        self.user = user
    }
}

struct MobileApiErrorPayload: Codable, Equatable {
    let error: String
}

public enum ElevatorFloor: Int, CaseIterable, Identifiable {
    case lobby = 1
    case quests = 2
    case profile = 3

    public var id: Int { rawValue }

    public var floorCode: String {
        "F\(rawValue)"
    }

    public var title: String {
        switch self {
        case .lobby: return "Lobby"
        case .quests: return "Quests"
        case .profile: return "Profile"
        }
    }

    public var subtitle: String {
        switch self {
        case .lobby: return "Ascent & XP"
        case .quests: return "Practice Tracks"
        case .profile: return "Pass & Org"
        }
    }

    public var systemImage: String {
        switch self {
        case .lobby: return "arrow.up.square.fill"
        case .quests: return "list.number"
        case .profile: return "person.crop.rectangle.stack"
        }
    }
}

public struct FloorProgress: Equatable {
    public static let xpPerFloor = 500

    public let totalXp: Int
    public let floorNumber: Int
    public let xpIntoCurrentFloor: Int
    public let xpToNextFloor: Int
    public let progressFraction: Double
    public let tierLabel: String

    public static func compute(totalXp: Int) -> FloorProgress {
        let clampedXp = max(0, totalXp)
        let floorNumber = (clampedXp / xpPerFloor) + 1
        let xpIntoFloor = clampedXp % xpPerFloor
        let xpRemaining = xpPerFloor - xpIntoFloor
        let fraction = Double(xpIntoFloor) / Double(xpPerFloor)

        let tier: String
        switch floorNumber {
        case 1: tier = "Ground Lobby"
        case 2...3: tier = "Rising Floor"
        case 4...6: tier = "Mid-Rise Craft"
        case 7...10: tier = "Executive Deck"
        default: tier = "Skyline Suite"
        }

        return FloorProgress(
            totalXp: clampedXp,
            floorNumber: floorNumber,
            xpIntoCurrentFloor: xpIntoFloor,
            xpToNextFloor: xpRemaining,
            progressFraction: fraction,
            tierLabel: tier
        )
    }
}

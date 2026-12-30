import SwiftUI

public enum XPElevatorTheme {
    public static let deepIndigo = Color(red: 15.0 / 255.0, green: 16.0 / 255.0, blue: 43.0 / 255.0)
    public static let shaftSurface = Color(red: 23.0 / 255.0, green: 25.0 / 255.0, blue: 61.0 / 255.0)
    public static let cardSurface = Color(red: 28.0 / 255.0, green: 31.0 / 255.0, blue: 74.0 / 255.0)
    public static let borderIndigo = Color(red: 49.0 / 255.0, green: 53.0 / 255.0, blue: 112.0 / 255.0)

    public static let electricViolet = Color(red: 99.0 / 255.0, green: 102.0 / 255.0, blue: 241.0 / 255.0)
    public static let electricCyan = Color(red: 34.0 / 255.0, green: 211.0 / 255.0, blue: 238.0 / 255.0)

    public static let textPrimary = Color.white
    public static let textSecondary = Color(red: 179.0 / 255.0, green: 186.0 / 255.0, blue: 224.0 / 255.0)
    public static let textMuted = Color(red: 126.0 / 255.0, green: 134.0 / 255.0, blue: 178.0 / 255.0)
    public static let alertCoral = Color(red: 248.0 / 255.0, green: 113.0 / 255.0, blue: 113.0 / 255.0)

    public static var ascentGradient: LinearGradient {
        LinearGradient(
            colors: [electricViolet, electricCyan],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
    }

    public static var shaftBackgroundGradient: LinearGradient {
        LinearGradient(
            colors: [
                deepIndigo,
                Color(red: 19.0 / 255.0, green: 20.0 / 255.0, blue: 54.0 / 255.0),
                deepIndigo
            ],
            startPoint: .top,
            endPoint: .bottom
        )
    }

    public static func geometricNumeralFont(size: CGFloat) -> Font {
        .system(size: size, weight: .bold, design: .rounded).monospacedDigit()
    }
}

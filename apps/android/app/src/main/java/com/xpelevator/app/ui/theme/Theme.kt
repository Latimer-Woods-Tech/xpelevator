package com.xpelevator.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

object XPElevatorColors {
    val DeepIndigo = Color(0xFF0F102B)
    val SurfaceIndigo = Color(0xFF17193D)
    val ElevatedCard = Color(0xFF1F2250)
    val BorderIndigo = Color(0xFF313670)
    val ElectricIndigo = Color(0xFF6366F1)
    val ElectricCyan = Color(0xFF22D3EE)
    val EmeraldCleared = Color(0xFF34D399)
    val ErrorCoral = Color(0xFFF87171)
    val TextPrimary = Color(0xFFF8FAFC)
    val TextMuted = Color(0xFF94A3B8)
}

private val XPElevatorDarkScheme = darkColorScheme(
    primary = XPElevatorColors.ElectricIndigo,
    onPrimary = Color.White,
    secondary = XPElevatorColors.ElectricCyan,
    onSecondary = XPElevatorColors.DeepIndigo,
    background = XPElevatorColors.DeepIndigo,
    onBackground = XPElevatorColors.TextPrimary,
    surface = XPElevatorColors.SurfaceIndigo,
    onSurface = XPElevatorColors.TextPrimary,
    surfaceVariant = XPElevatorColors.ElevatedCard,
    onSurfaceVariant = XPElevatorColors.TextMuted,
    outline = XPElevatorColors.BorderIndigo,
    error = XPElevatorColors.ErrorCoral,
    onError = XPElevatorColors.DeepIndigo
)

@Composable
fun XPElevatorTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = XPElevatorDarkScheme,
        content = content
    )
}

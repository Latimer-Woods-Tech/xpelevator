package com.xpelevator.app.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xpelevator.app.ElevatorFloor
import com.xpelevator.app.ExternalBrowserHelper
import com.xpelevator.app.FloorStatus
import com.xpelevator.app.MobileMeResponse
import com.xpelevator.app.XPElevatorUiState
import com.xpelevator.app.XpFloorCalculator
import com.xpelevator.app.ui.theme.XPElevatorColors

@Composable
fun XPElevatorScreen(
    uiState: XPElevatorUiState,
    onTokenInputChanged: (String) -> Unit,
    onSignIn: () -> Unit,
    onRefresh: () -> Unit,
    onSignOut: () -> Unit
) {
    val context = LocalContext.current
    val backgroundBrush = Brush.verticalGradient(
        colors = listOf(
            XPElevatorColors.DeepIndigo,
            Color(0xFF131538),
            XPElevatorColors.DeepIndigo
        )
    )

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(backgroundBrush)
            .safeDrawingPadding()
    ) {
        val profile = uiState.profile
        if (profile == null) {
            SignedOutView(
                uiState = uiState,
                onTokenInputChanged = onTokenInputChanged,
                onSignIn = onSignIn,
                onOpenWebSignIn = {
                    ExternalBrowserHelper.openTrustedUrl(context, ExternalBrowserHelper.SIGN_IN_URL)
                }
            )
        } else {
            ElevatorDashboardView(
                profile = profile,
                isLoading = uiState.isLoading,
                errorMessage = uiState.errorMessage,
                onRefresh = onRefresh,
                onSignOut = onSignOut,
                onOpenSimulate = {
                    ExternalBrowserHelper.openTrustedUrl(context, ExternalBrowserHelper.SIMULATE_URL)
                }
            )
        }
    }
}

@Composable
private fun SignedOutView(
    uiState: XPElevatorUiState,
    onTokenInputChanged: (String) -> Unit,
    onSignIn: () -> Unit,
    onOpenWebSignIn: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 24.dp, vertical = 32.dp),
        verticalArrangement = Arrangement.Center
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier
                    .size(44.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(
                        Brush.linearGradient(
                            listOf(
                                XPElevatorColors.ElectricIndigo,
                                XPElevatorColors.ElectricCyan
                            )
                        )
                    ),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = "XP",
                    color = XPElevatorColors.DeepIndigo,
                    fontWeight = FontWeight.Black,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 18.sp
                )
            }
            Spacer(modifier = Modifier.width(12.dp))
            Column {
                Text(
                    text = "XPELEVATOR",
                    color = XPElevatorColors.TextPrimary,
                    fontWeight = FontWeight.Black,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 22.sp,
                    letterSpacing = 2.sp
                )
                Text(
                    text = "ELEVATOR FLOOR TELEMETRY",
                    color = XPElevatorColors.ElectricCyan,
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 11.sp,
                    letterSpacing = 1.5.sp
                )
            }
        }

        Spacer(modifier = Modifier.height(28.dp))

        Surface(
            color = XPElevatorColors.SurfaceIndigo,
            shape = RoundedCornerShape(20.dp),
            border = BorderStroke(1.dp, XPElevatorColors.BorderIndigo)
        ) {
            Column(modifier = Modifier.padding(20.dp)) {
                Text(
                    text = "Board the Elevator",
                    color = XPElevatorColors.TextPrimary,
                    fontSize = 20.sp,
                    fontWeight = FontWeight.Bold
                )
                Spacer(modifier = Modifier.height(6.dp))
                Text(
                    text = "Paste your XPElevator mobile session token to track your current XP floor, simulation score average, and vertical ascent.",
                    color = XPElevatorColors.TextMuted,
                    fontSize = 14.sp,
                    lineHeight = 20.sp
                )

                Spacer(modifier = Modifier.height(18.dp))

                OutlinedTextField(
                    value = uiState.tokenInput,
                    onValueChange = onTokenInputChanged,
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Mobile Bearer Token") },
                    placeholder = { Text("eyJhbGciOiJIUzI1NiIs...") },
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(
                        keyboardType = KeyboardType.Password,
                        imeAction = ImeAction.Done,
                        autoCorrectEnabled = false
                    ),
                    keyboardActions = KeyboardActions(onDone = { onSignIn() }),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = XPElevatorColors.ElectricCyan,
                        unfocusedBorderColor = XPElevatorColors.BorderIndigo,
                        focusedLabelColor = XPElevatorColors.ElectricCyan,
                        unfocusedLabelColor = XPElevatorColors.TextMuted,
                        focusedTextColor = XPElevatorColors.TextPrimary,
                        unfocusedTextColor = XPElevatorColors.TextPrimary,
                        cursorColor = XPElevatorColors.ElectricCyan
                    )
                )

                if (uiState.errorMessage != null) {
                    Spacer(modifier = Modifier.height(12.dp))
                    Surface(
                        color = XPElevatorColors.ErrorCoral.copy(alpha = 0.14f),
                        shape = RoundedCornerShape(10.dp),
                        border = BorderStroke(1.dp, XPElevatorColors.ErrorCoral.copy(alpha = 0.45f))
                    ) {
                        Text(
                            text = uiState.errorMessage,
                            color = XPElevatorColors.ErrorCoral,
                            fontSize = 13.sp,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp)
                        )
                    }
                }

                Spacer(modifier = Modifier.height(18.dp))

                Button(
                    onClick = onSignIn,
                    enabled = !uiState.isLoading,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(50.dp),
                    shape = RoundedCornerShape(14.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = XPElevatorColors.ElectricIndigo,
                        contentColor = Color.White
                    )
                ) {
                    if (uiState.isLoading) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(20.dp),
                            color = XPElevatorColors.ElectricCyan,
                            strokeWidth = 2.5.dp
                        )
                    } else {
                        Text(
                            text = "Connect to xpelevator.com",
                            fontWeight = FontWeight.Bold,
                            fontSize = 15.sp
                        )
                    }
                }

                Spacer(modifier = Modifier.height(10.dp))

                OutlinedButton(
                    onClick = onOpenWebSignIn,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(46.dp),
                    shape = RoundedCornerShape(14.dp),
                    border = BorderStroke(1.dp, XPElevatorColors.BorderIndigo),
                    colors = ButtonDefaults.outlinedButtonColors(
                        contentColor = XPElevatorColors.ElectricCyan
                    )
                ) {
                    Text(
                        text = "Sign in on xpelevator.com",
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 14.sp
                    )
                }
            }
        }
    }
}

@Composable
private fun ElevatorDashboardView(
    profile: MobileMeResponse,
    isLoading: Boolean,
    errorMessage: String?,
    onRefresh: () -> Unit,
    onSignOut: () -> Unit,
    onOpenSimulate: () -> Unit
) {
    val xp = profile.xp
    val activeFloor = xp.level.coerceAtLeast(XpFloorCalculator.floorForXp(xp.totalXp))
    val floorProgress = XpFloorCalculator.floorProgressFraction(xp.totalXp)
    val xpIntoFloor = XpFloorCalculator.xpIntoCurrentFloor(xp.totalXp)
    val xpNeeded = XpFloorCalculator.xpToNextFloor(xp.totalXp)
    val floors = XpFloorCalculator.buildFloorStack(currentFloor = activeFloor)

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 16.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = profile.user.name ?: profile.user.email ?: "XPElevator Operator",
                    color = XPElevatorColors.TextPrimary,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                val orgSubtitle = profile.org?.let { org ->
                    "${org.name ?: org.slug ?: "Organization"} • ${org.plan}"
                } ?: profile.user.role
                Text(
                    text = orgSubtitle,
                    color = XPElevatorColors.ElectricCyan,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }

            Row(verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = onRefresh, enabled = !isLoading) {
                    Text(
                        text = if (isLoading) "Syncing..." else "Sync",
                        color = XPElevatorColors.ElectricCyan,
                        fontWeight = FontWeight.SemiBold
                    )
                }
                TextButton(onClick = onSignOut) {
                    Text(
                        text = "Sign Out",
                        color = XPElevatorColors.TextMuted,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }
        }

        if (errorMessage != null) {
            Spacer(modifier = Modifier.height(10.dp))
            Surface(
                color = XPElevatorColors.ErrorCoral.copy(alpha = 0.14f),
                shape = RoundedCornerShape(10.dp),
                border = BorderStroke(1.dp, XPElevatorColors.ErrorCoral.copy(alpha = 0.4f))
            ) {
                Text(
                    text = errorMessage,
                    color = XPElevatorColors.ErrorCoral,
                    fontSize = 13.sp,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)
                )
            }
        }

        Spacer(modifier = Modifier.height(14.dp))

        // Hero Floor Readout Card
        Surface(
            color = XPElevatorColors.SurfaceIndigo,
            shape = RoundedCornerShape(22.dp),
            border = BorderStroke(1.dp, XPElevatorColors.ElectricIndigo.copy(alpha = 0.65f))
        ) {
            Column(modifier = Modifier.padding(20.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.Bottom
                ) {
                    Column {
                        Text(
                            text = "CURRENT FLOOR",
                            color = XPElevatorColors.ElectricCyan,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = 1.6.sp
                        )
                        Text(
                            text = activeFloor.toString().padStart(2, '0'),
                            color = XPElevatorColors.TextPrimary,
                            fontSize = 68.sp,
                            fontWeight = FontWeight.Black,
                            fontFamily = FontFamily.Monospace,
                            lineHeight = 70.sp
                        )
                    }

                    Column(horizontalAlignment = Alignment.End) {
                        Text(
                            text = "${xp.totalXp} XP",
                            color = XPElevatorColors.ElectricCyan,
                            fontSize = 22.sp,
                            fontWeight = FontWeight.ExtraBold,
                            fontFamily = FontFamily.Monospace
                        )
                        Text(
                            text = "$xpNeeded XP to Floor ${activeFloor + 1}",
                            color = XPElevatorColors.TextMuted,
                            fontSize = 12.sp
                        )
                    }
                }

                Spacer(modifier = Modifier.height(14.dp))

                LinearProgressIndicator(
                    progress = { floorProgress.coerceIn(0f, 1f) },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(10.dp)
                        .clip(RoundedCornerShape(999.dp)),
                    color = XPElevatorColors.ElectricCyan,
                    trackColor = XPElevatorColors.ElevatedCard
                )

                Spacer(modifier = Modifier.height(8.dp))

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = "$xpIntoFloor / ${XpFloorCalculator.XP_PER_FLOOR} XP this floor",
                        color = XPElevatorColors.TextMuted,
                        fontSize = 12.sp
                    )
                    Text(
                        text = "${(floorProgress * 100).toInt()}%",
                        color = XPElevatorColors.ElectricCyan,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                        fontFamily = FontFamily.Monospace
                    )
                }
            }
        }

        Spacer(modifier = Modifier.height(14.dp))

        // Session Metrics Row
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            MetricTile(
                label = "COMPLETED",
                value = xp.completedSessions.toString(),
                modifier = Modifier.weight(1f)
            )
            MetricTile(
                label = "TOTAL DRILLS",
                value = xp.totalSessions.toString(),
                modifier = Modifier.weight(1f)
            )
            MetricTile(
                label = "AVG SCORE",
                value = xp.averageScore?.let { String.format("%.1f", it) } ?: "--",
                modifier = Modifier.weight(1f)
            )
        }

        Spacer(modifier = Modifier.height(18.dp))

        // Vertical Elevator Floor Stack
        Text(
            text = "VERTICAL FLOOR STACK",
            color = XPElevatorColors.TextMuted,
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 1.6.sp
        )
        Spacer(modifier = Modifier.height(10.dp))

        Surface(
            color = XPElevatorColors.SurfaceIndigo,
            shape = RoundedCornerShape(20.dp),
            border = BorderStroke(1.dp, XPElevatorColors.BorderIndigo)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                floors.forEach { floor ->
                    FloorShaftRow(floor = floor)
                }
            }
        }

        Spacer(modifier = Modifier.height(18.dp))

        Button(
            onClick = onOpenSimulate,
            modifier = Modifier
                .fillMaxWidth()
                .height(50.dp),
            shape = RoundedCornerShape(14.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = XPElevatorColors.ElectricIndigo,
                contentColor = Color.White
            )
        ) {
            Text(
                text = "Launch Simulation on xpelevator.com",
                fontWeight = FontWeight.Bold,
                fontSize = 15.sp
            )
        }
    }
}

@Composable
private fun MetricTile(
    label: String,
    value: String,
    modifier: Modifier = Modifier
) {
    Surface(
        modifier = modifier,
        color = XPElevatorColors.SurfaceIndigo,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, XPElevatorColors.BorderIndigo)
    ) {
        Column(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 14.dp),
            horizontalAlignment = Alignment.Start
        ) {
            Text(
                text = label,
                color = XPElevatorColors.TextMuted,
                fontSize = 10.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 1.sp
            )
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = value,
                color = XPElevatorColors.TextPrimary,
                fontSize = 22.sp,
                fontWeight = FontWeight.Black,
                fontFamily = FontFamily.Monospace
            )
        }
    }
}

@Composable
private fun FloorShaftRow(floor: ElevatorFloor) {
    val isCurrent = floor.status == FloorStatus.CURRENT
    val isCleared = floor.status == FloorStatus.CLEARED

    val containerColor = when (floor.status) {
        FloorStatus.CURRENT -> XPElevatorColors.ElectricIndigo.copy(alpha = 0.24f)
        FloorStatus.CLEARED -> XPElevatorColors.ElevatedCard.copy(alpha = 0.7f)
        FloorStatus.UPCOMING -> XPElevatorColors.DeepIndigo.copy(alpha = 0.55f)
    }
    val borderColor = when (floor.status) {
        FloorStatus.CURRENT -> XPElevatorColors.ElectricCyan
        FloorStatus.CLEARED -> XPElevatorColors.EmeraldCleared.copy(alpha = 0.45f)
        FloorStatus.UPCOMING -> XPElevatorColors.BorderIndigo
    }
    val indicatorColor = when (floor.status) {
        FloorStatus.CURRENT -> XPElevatorColors.ElectricCyan
        FloorStatus.CLEARED -> XPElevatorColors.EmeraldCleared
        FloorStatus.UPCOMING -> XPElevatorColors.TextMuted.copy(alpha = 0.4f)
    }
    val statusBadge = when (floor.status) {
        FloorStatus.CURRENT -> "ACTIVE CAR"
        FloorStatus.CLEARED -> "CLEARED"
        FloorStatus.UPCOMING -> "LOCKED"
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(containerColor)
            .border(1.dp, borderColor, RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier
                    .size(12.dp)
                    .clip(CircleShape)
                    .background(indicatorColor)
            )
            Spacer(modifier = Modifier.width(12.dp))
            Text(
                text = "F${floor.floorNumber.toString().padStart(2, '0')}",
                color = if (isCurrent) XPElevatorColors.ElectricCyan else XPElevatorColors.TextPrimary,
                fontSize = 20.sp,
                fontWeight = FontWeight.Black,
                fontFamily = FontFamily.Monospace
            )
            Spacer(modifier = Modifier.width(12.dp))
            Text(
                text = "${floor.minXp} XP+",
                color = XPElevatorColors.TextMuted,
                fontSize = 13.sp,
                fontFamily = FontFamily.Monospace
            )
        }

        Text(
            text = statusBadge,
            color = when {
                isCurrent -> XPElevatorColors.ElectricCyan
                isCleared -> XPElevatorColors.EmeraldCleared
                else -> XPElevatorColors.TextMuted
            },
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 1.sp
        )
    }
}

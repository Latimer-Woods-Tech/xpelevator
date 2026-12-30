package com.xpelevator.app.ui

import android.Manifest
import android.content.pm.PackageManager
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.os.Build
import android.speech.tts.TextToSpeech
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.material3.AlertDialog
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
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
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
import androidx.core.content.ContextCompat
import com.xpelevator.app.ElevatorFloor
import com.xpelevator.app.ExternalBrowserHelper
import com.xpelevator.app.FloorStatus
import com.xpelevator.app.MobileMeResponse
import com.xpelevator.app.RehearsalUiState
import com.xpelevator.app.SandboxScenarioPreset
import com.xpelevator.app.XPElevatorUiState
import com.xpelevator.app.XpFloorCalculator
import com.xpelevator.app.ui.theme.XPElevatorColors
import java.io.File
import java.util.Locale

@Composable
fun XPElevatorScreen(
    uiState: XPElevatorUiState,
    onTokenInputChanged: (String) -> Unit,
    onSignIn: () -> Unit,
    onRefresh: () -> Unit,
    onSignOut: () -> Unit,
    onDeleteAccount: () -> Unit = {},
    onOpenRehearsal: () -> Unit = {},
    onCloseRehearsal: () -> Unit = {},
    onSelectPreset: (SandboxScenarioPreset) -> Unit = {},
    onRehearsalDraftChanged: (String) -> Unit = {},
    onSendRehearsalTurn: () -> Unit = {},
    onSubmitRecordedAudio: (ByteArray) -> Unit = {}
) {
    val context = LocalContext.current
    val backgroundBrush = Brush.verticalGradient(
        colors = listOf(
            Color(0xFF07090F),
            Color(0xFF0F1424),
            Color(0xFF07090F)
        )
    )

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(backgroundBrush)
            .safeDrawingPadding()
    ) {
        if (uiState.rehearsal.isOpen) {
            NativeRehearsalRoomView(
                state = uiState.rehearsal,
                isSignedIn = uiState.isAuthenticated,
                onClose = onCloseRehearsal,
                onSelectPreset = onSelectPreset,
                onDraftChanged = onRehearsalDraftChanged,
                onSend = onSendRehearsalTurn,
                onSubmitAudio = onSubmitRecordedAudio
            )
        } else if (uiState.profile == null) {
            SignedOutView(
                uiState = uiState,
                onTokenInputChanged = onTokenInputChanged,
                onSignIn = onSignIn,
                onOpenWebSignIn = {
                    ExternalBrowserHelper.openTrustedUrl(context, ExternalBrowserHelper.SIGN_IN_URL)
                },
                onOpenRehearsal = onOpenRehearsal,
                onOpenPrivacy = {
                    ExternalBrowserHelper.openTrustedUrl(context, ExternalBrowserHelper.PRIVACY_URL)
                },
                onOpenTerms = {
                    ExternalBrowserHelper.openTrustedUrl(context, ExternalBrowserHelper.TERMS_URL)
                }
            )
        } else {
            ElevatorDashboardView(
                profile = uiState.profile,
                isLoading = uiState.isLoading,
                errorMessage = uiState.errorMessage,
                onRefresh = onRefresh,
                onSignOut = onSignOut,
                onDeleteAccount = onDeleteAccount,
                onOpenRehearsal = onOpenRehearsal,
                onOpenPrivacy = {
                    ExternalBrowserHelper.openTrustedUrl(context, ExternalBrowserHelper.PRIVACY_URL)
                },
                onOpenTerms = {
                    ExternalBrowserHelper.openTrustedUrl(context, ExternalBrowserHelper.TERMS_URL)
                }
            )
        }
    }
}

@Composable
private fun NativeRehearsalRoomView(
    state: RehearsalUiState,
    isSignedIn: Boolean,
    onClose: () -> Unit,
    onSelectPreset: (SandboxScenarioPreset) -> Unit,
    onDraftChanged: (String) -> Unit,
    onSend: () -> Unit,
    onSubmitAudio: (ByteArray) -> Unit
) {
    val context = LocalContext.current
    var ttsReady by remember { mutableStateOf(false) }
    val tts = remember {
        var instance: TextToSpeech? = null
        instance = TextToSpeech(context) { status ->
            if (status == TextToSpeech.SUCCESS) {
                instance?.language = Locale.US
                ttsReady = true
            }
        }
        instance
    }
    var mediaPlayer by remember { mutableStateOf<MediaPlayer?>(null) }
    var activeTtsFile by remember { mutableStateOf<File?>(null) }
    var recorder by remember { mutableStateOf<MediaRecorder?>(null) }
    var recordingFile by remember { mutableStateOf<File?>(null) }
    var isRecording by remember { mutableStateOf(false) }

    fun stopAllVoice() {
        try {
            mediaPlayer?.stop()
        } catch (_: Exception) {}
        try {
            mediaPlayer?.release()
        } catch (_: Exception) {}
        mediaPlayer = null
        activeTtsFile?.delete()
        activeTtsFile = null
        tts?.stop()
    }

    fun startMicRecording() {
        stopAllVoice()
        val outFile = File(context.cacheDir, "xp-ephemeral-${System.currentTimeMillis()}.m4a")
        val rec = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            MediaRecorder(context)
        } else {
            @Suppress("DEPRECATION")
            MediaRecorder()
        }
        try {
            rec.setAudioSource(MediaRecorder.AudioSource.MIC)
            rec.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            rec.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            rec.setAudioSamplingRate(16000)
            rec.setAudioEncodingBitRate(48000)
            rec.setOutputFile(outFile.absolutePath)
            rec.prepare()
            rec.start()
            recorder = rec
            recordingFile = outFile
            isRecording = true
        } catch (_: Exception) {
            try { rec.release() } catch (_: Exception) {}
            outFile.delete()
            isRecording = false
        }
    }

    fun stopMicAndSend() {
        val rec = recorder
        val file = recordingFile
        recorder = null
        recordingFile = null
        isRecording = false
        try {
            rec?.stop()
        } catch (_: Exception) {}
        try {
            rec?.release()
        } catch (_: Exception) {}
        if (file != null && file.exists()) {
            val bytes = try { file.readBytes() } catch (_: Exception) { ByteArray(0) }
            file.delete()
            if (bytes.isNotEmpty()) {
                onSubmitAudio(bytes)
            }
        }
    }

    val micPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) startMicRecording()
    }

    DisposableEffect(Unit) {
        onDispose {
            stopAllVoice()
            tts?.shutdown()
            try { recorder?.stop() } catch (_: Exception) {}
            try { recorder?.release() } catch (_: Exception) {}
            recordingFile?.delete()
        }
    }

    LaunchedEffect(state.lastSpokenReply, state.lastNeuralMp3, ttsReady) {
        val line = state.lastSpokenReply ?: return@LaunchedEffect
        val mp3 = state.lastNeuralMp3
        if (mp3 != null && mp3.isNotEmpty()) {
            stopAllVoice()
            val tempMp3 = File(context.cacheDir, "xp-tts-${System.currentTimeMillis()}.mp3")
            var mp: MediaPlayer? = null
            try {
                tempMp3.writeBytes(mp3)
                activeTtsFile = tempMp3
                mp = MediaPlayer()
                mp.setDataSource(tempMp3.absolutePath)
                mp.setOnCompletionListener {
                    try { mp.release() } catch (_: Exception) {}
                    if (mediaPlayer === mp) mediaPlayer = null
                    tempMp3.delete()
                    if (activeTtsFile == tempMp3) activeTtsFile = null
                }
                mp.prepare()
                mp.start()
                mediaPlayer = mp
                return@LaunchedEffect
            } catch (_: Exception) {
                try { mp?.release() } catch (_: Exception) {}
                tempMp3.delete()
                if (activeTtsFile == tempMp3) activeTtsFile = null
            }
        }
        if (ttsReady) {
            tts?.speak(line, TextToSpeech.QUEUE_FLUSH, null, "xp-turn")
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp, vertical = 12.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column {
                Text(
                    text = "MIDNIGHT STUDIO · CALL STAGE",
                    color = Color(0xFFE5B567),
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 1.5.sp
                )
                Text(
                    text = if (state.scorecard != null) "Game Tape Ready" else "Turn ${(state.turn + 1).coerceAtMost(3)} of 3",
                    color = XPElevatorColors.TextPrimary,
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Bold
                )
            }
            TextButton(onClick = {
                stopAllVoice()
                onClose()
            }) {
                Text("Close", color = XPElevatorColors.TextMuted, fontWeight = FontWeight.SemiBold)
            }
        }

        Spacer(modifier = Modifier.height(8.dp))

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            SandboxScenarioPreset.ALL.forEach { preset ->
                val active = preset.id == state.selectedPreset.id
                OutlinedButton(
                    onClick = {
                        stopAllVoice()
                        onSelectPreset(preset)
                    },
                    shape = RoundedCornerShape(999.dp),
                    border = BorderStroke(
                        1.dp,
                        if (active) Color(0xFFE5B567) else XPElevatorColors.BorderIndigo
                    ),
                    colors = ButtonDefaults.outlinedButtonColors(
                        containerColor = if (active) Color(0x33E5B567) else Color.Transparent,
                        contentColor = if (active) Color(0xFFE5B567) else XPElevatorColors.TextPrimary
                    )
                ) {
                    Text("${preset.label} · ${preset.badge}", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }

        Spacer(modifier = Modifier.height(10.dp))

        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            state.messages.forEach { msg ->
                val isUser = msg.role == "user"
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    color = if (isUser) Color(0xFF16A34A) else XPElevatorColors.SurfaceIndigo,
                    shape = RoundedCornerShape(16.dp),
                    border = BorderStroke(1.dp, if (isUser) Color.Transparent else XPElevatorColors.BorderIndigo)
                ) {
                    Column(modifier = Modifier.padding(14.dp)) {
                        Text(
                            text = if (isUser) "YOU" else state.selectedPreset.customerName.uppercase(),
                            color = if (isUser) Color.White.copy(alpha = 0.85f) else Color(0xFFE5B567),
                            fontSize = 10.sp,
                            fontWeight = FontWeight.Bold,
                            fontFamily = FontFamily.Monospace
                        )
                        Spacer(modifier = Modifier.height(4.dp))
                        Text(
                            text = msg.content,
                            color = Color.White,
                            fontSize = 14.sp,
                            lineHeight = 20.sp
                        )
                    }
                }
            }

            if (state.isSending) {
                Text(
                    text = "${state.selectedPreset.customerName} is responding…",
                    color = Color(0xFFE5B567),
                    fontSize = 13.sp
                )
            }

            state.scorecard?.let { card ->
                Surface(
                    color = XPElevatorColors.SurfaceIndigo,
                    shape = RoundedCornerShape(18.dp),
                    border = BorderStroke(1.dp, Color(0xFFE5B567))
                ) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(
                            text = "GAME TAPE SCORECARD · ${String.format(Locale.US, "%.1f", card.overallScore)} / 10",
                            color = Color(0xFFE5B567),
                            fontSize = 14.sp,
                            fontWeight = FontWeight.ExtraBold,
                            fontFamily = FontFamily.Monospace
                        )
                        card.criteriaScores.forEach { c ->
                            Text(
                                text = "${c.label}: ${String.format(Locale.US, "%.1f", c.score)}/10 — ${c.feedback}",
                                color = XPElevatorColors.TextPrimary,
                                fontSize = 13.sp
                            )
                        }
                        if (card.nextStepTip.isNotBlank()) {
                            Text(
                                text = "Next round: ${card.nextStepTip}",
                                color = XPElevatorColors.ElectricCyan,
                                fontSize = 12.sp
                            )
                        }
                        Button(
                            onClick = { onSelectPreset(state.selectedPreset) },
                            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF22C55E), contentColor = Color(0xFF07090F))
                        ) {
                            Text("Practice Again", fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
        }

        state.error?.let { err ->
            Spacer(modifier = Modifier.height(6.dp))
            Text(text = err, color = XPElevatorColors.ErrorCoral, fontSize = 12.sp)
        }

        if (state.scorecard == null) {
            Spacer(modifier = Modifier.height(8.dp))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (isSignedIn) {
                    Button(
                        onClick = {
                            if (isRecording) {
                                stopMicAndSend()
                            } else {
                                val hasPerm = ContextCompat.checkSelfPermission(
                                    context,
                                    Manifest.permission.RECORD_AUDIO
                                ) == PackageManager.PERMISSION_GRANTED
                                if (hasPerm) startMicRecording() else micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                            }
                        },
                        enabled = !state.isSending,
                        shape = RoundedCornerShape(14.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (isRecording) XPElevatorColors.ErrorCoral else XPElevatorColors.ElevatedCard,
                            contentColor = Color.White
                        )
                    ) {
                        Text(if (isRecording) "Send Mic" else "Speak", fontWeight = FontWeight.Bold, fontSize = 13.sp)
                    }
                }

                OutlinedTextField(
                    value = state.draft,
                    onValueChange = {
                        stopAllVoice()
                        onDraftChanged(it)
                    },
                    modifier = Modifier.weight(1f),
                    placeholder = { Text("Answer ${state.selectedPreset.customerName}…", fontSize = 13.sp) },
                    singleLine = true,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = Color(0xFF22C55E),
                        unfocusedBorderColor = XPElevatorColors.BorderIndigo,
                        focusedTextColor = XPElevatorColors.TextPrimary,
                        unfocusedTextColor = XPElevatorColors.TextPrimary
                    )
                )

                Button(
                    onClick = {
                        stopAllVoice()
                        onSend()
                    },
                    enabled = !state.isSending && state.draft.trim().isNotEmpty(),
                    shape = RoundedCornerShape(14.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = Color(0xFF22C55E),
                        contentColor = Color(0xFF07090F)
                    )
                ) {
                    Text("Send", fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

@Composable
private fun SignedOutView(
    uiState: XPElevatorUiState,
    onTokenInputChanged: (String) -> Unit,
    onSignIn: () -> Unit,
    onOpenWebSignIn: () -> Unit,
    onOpenRehearsal: () -> Unit,
    onOpenPrivacy: () -> Unit,
    onOpenTerms: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 24.dp, vertical = 28.dp),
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
                                Color(0xFFE5B567),
                                Color(0xFF22C55E)
                            )
                        )
                    ),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = "XP",
                    color = Color(0xFF07090F),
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
                    text = "MIDNIGHT STUDIO · CALL STAGE",
                    color = Color(0xFFE5B567),
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 11.sp,
                    letterSpacing = 1.5.sp
                )
            }
        }

        Spacer(modifier = Modifier.height(22.dp))

        Button(
            onClick = onOpenRehearsal,
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp),
            shape = RoundedCornerShape(16.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = Color(0xFF22C55E),
                contentColor = Color(0xFF07090F)
            )
        ) {
            Text(
                text = "Answer 60-Second Practice Call",
                fontWeight = FontWeight.ExtraBold,
                fontSize = 15.sp
            )
        }

        Spacer(modifier = Modifier.height(16.dp))

        Surface(
            color = XPElevatorColors.SurfaceIndigo,
            shape = RoundedCornerShape(20.dp),
            border = BorderStroke(1.dp, XPElevatorColors.BorderIndigo)
        ) {
            Column(modifier = Modifier.padding(20.dp)) {
                Text(
                    text = "Sign In to Your Workspace",
                    color = XPElevatorColors.TextPrimary,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold
                )
                Spacer(modifier = Modifier.height(6.dp))
                Text(
                    text = "Sign in on xpelevator.com to connect automatically, or paste a mobile pass token below.",
                    color = XPElevatorColors.TextMuted,
                    fontSize = 13.sp,
                    lineHeight = 19.sp
                )

                Spacer(modifier = Modifier.height(14.dp))

                Button(
                    onClick = onOpenWebSignIn,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(48.dp),
                    shape = RoundedCornerShape(14.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = XPElevatorColors.ElectricIndigo,
                        contentColor = Color.White
                    )
                ) {
                    Text(
                        text = "Sign in on xpelevator.com",
                        fontWeight = FontWeight.Bold,
                        fontSize = 14.sp
                    )
                }

                Spacer(modifier = Modifier.height(14.dp))

                OutlinedTextField(
                    value = uiState.tokenInput,
                    onValueChange = onTokenInputChanged,
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Or Paste Mobile Token") },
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
                    Spacer(modifier = Modifier.height(10.dp))
                    Text(
                        text = uiState.errorMessage,
                        color = XPElevatorColors.ErrorCoral,
                        fontSize = 12.sp
                    )
                }

                Spacer(modifier = Modifier.height(12.dp))

                OutlinedButton(
                    onClick = onSignIn,
                    enabled = !uiState.isLoading,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(46.dp),
                    shape = RoundedCornerShape(14.dp),
                    border = BorderStroke(1.dp, XPElevatorColors.BorderIndigo),
                    colors = ButtonDefaults.outlinedButtonColors(
                        contentColor = XPElevatorColors.ElectricCyan
                    )
                ) {
                    if (uiState.isLoading) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(18.dp),
                            color = XPElevatorColors.ElectricCyan,
                            strokeWidth = 2.dp
                        )
                    } else {
                        Text("Connect with Token", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(14.dp))

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.Center
        ) {
            TextButton(onClick = onOpenPrivacy) {
                Text("Privacy Policy", color = XPElevatorColors.TextMuted, fontSize = 12.sp)
            }
            TextButton(onClick = onOpenTerms) {
                Text("Terms of Service", color = XPElevatorColors.TextMuted, fontSize = 12.sp)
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
    onDeleteAccount: () -> Unit,
    onOpenRehearsal: () -> Unit,
    onOpenPrivacy: () -> Unit,
    onOpenTerms: () -> Unit
) {
    var showDeleteDialog by remember { mutableStateOf(false) }
    val xp = profile.xp
    val activeFloor = xp.level.coerceAtLeast(XpFloorCalculator.floorForXp(xp.totalXp))
    val floorProgress = XpFloorCalculator.floorProgressFraction(xp.totalXp)
    val xpIntoFloor = XpFloorCalculator.xpIntoCurrentFloor(xp.totalXp)
    val xpNeeded = XpFloorCalculator.xpToNextFloor(xp.totalXp)
    val floors = XpFloorCalculator.buildFloorStack(currentFloor = activeFloor)

    if (showDeleteDialog) {
        AlertDialog(
            onDismissRequest = { showDeleteDialog = false },
            title = { Text("Delete Account & Practice Data?") },
            text = {
                Text(
                    "This permanently erases your XPElevator profile, practice sessions, transcripts, scores, and readiness certificates. This action cannot be undone."
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        showDeleteDialog = false
                        onDeleteAccount()
                    }
                ) {
                    Text("Permanently Delete", color = XPElevatorColors.ErrorCoral, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { showDeleteDialog = false }) {
                    Text("Cancel")
                }
            }
        )
    }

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
                    text = profile.user.name ?: profile.user.email ?: "XPElevator Member",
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
                    color = Color(0xFFE5B567),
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
            Text(
                text = errorMessage,
                color = XPElevatorColors.ErrorCoral,
                fontSize = 13.sp
            )
        }

        Spacer(modifier = Modifier.height(14.dp))

        Button(
            onClick = onOpenRehearsal,
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp),
            shape = RoundedCornerShape(16.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = Color(0xFF22C55E),
                contentColor = Color(0xFF07090F)
            )
        ) {
            Text(
                text = "Enter Call Stage (Spoken Rehearsal)",
                fontWeight = FontWeight.ExtraBold,
                fontSize = 15.sp
            )
        }

        Spacer(modifier = Modifier.height(14.dp))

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
                            color = Color(0xFFE5B567),
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = 1.6.sp
                        )
                        Text(
                            text = activeFloor.toString().padStart(2, '0'),
                            color = XPElevatorColors.TextPrimary,
                            fontSize = 64.sp,
                            fontWeight = FontWeight.Black,
                            fontFamily = FontFamily.Monospace,
                            lineHeight = 66.sp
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

                Spacer(modifier = Modifier.height(12.dp))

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

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            MetricTile(label = "COMPLETED", value = xp.completedSessions.toString(), modifier = Modifier.weight(1f))
            MetricTile(label = "TOTAL DRILLS", value = xp.totalSessions.toString(), modifier = Modifier.weight(1f))
            MetricTile(
                label = "AVG SCORE",
                value = xp.averageScore?.let { String.format(Locale.US, "%.1f", it) } ?: "--",
                modifier = Modifier.weight(1f)
            )
        }

        Spacer(modifier = Modifier.height(16.dp))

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

        OutlinedButton(
            onClick = { showDeleteDialog = true },
            enabled = !isLoading,
            modifier = Modifier
                .fillMaxWidth()
                .height(46.dp),
            shape = RoundedCornerShape(14.dp),
            border = BorderStroke(1.dp, XPElevatorColors.ErrorCoral.copy(alpha = 0.5f)),
            colors = ButtonDefaults.outlinedButtonColors(
                contentColor = XPElevatorColors.ErrorCoral
            )
        ) {
            Text(
                text = if (isLoading) "Deleting Account…" else "Delete Account & Data",
                fontWeight = FontWeight.SemiBold,
                fontSize = 13.sp
            )
        }

        Spacer(modifier = Modifier.height(8.dp))

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.Center
        ) {
            TextButton(onClick = onOpenPrivacy) {
                Text("Privacy Policy", color = XPElevatorColors.TextMuted, fontSize = 12.sp)
            }
            TextButton(onClick = onOpenTerms) {
                Text("Terms of Service", color = XPElevatorColors.TextMuted, fontSize = 12.sp)
            }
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

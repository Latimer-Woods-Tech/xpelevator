package com.xpelevator.app

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import com.xpelevator.app.ui.XPElevatorScreen
import com.xpelevator.app.ui.theme.XPElevatorTheme

class MainActivity : ComponentActivity() {
    private val vm: XPElevatorViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) {
            consumeCallbackIntent(intent)
        }

        setContent {
            XPElevatorTheme {
                val uiState by vm.uiState.collectAsState()
                XPElevatorScreen(
                    uiState = uiState,
                    onTokenInputChanged = vm::onTokenInputChanged,
                    onSignIn = { vm.signInWithToken() },
                    onRefresh = vm::refreshProfile,
                    onSignOut = vm::signOut,
                    onDeleteAccount = vm::deleteAccount,
                    onOpenRehearsal = vm::openRehearsal,
                    onCloseRehearsal = vm::closeRehearsal,
                    onSelectPreset = vm::selectRehearsalPreset,
                    onRehearsalDraftChanged = vm::onRehearsalDraftChanged,
                    onSendRehearsalTurn = { vm.sendRehearsalTurn() },
                    onSubmitRecordedAudio = vm::submitRecordedAudio
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        consumeCallbackIntent(intent)
    }

    private fun consumeCallbackIntent(incoming: Intent?) {
        val token = ExternalBrowserHelper.extractCallbackToken(incoming?.dataString)
        if (!token.isNullOrBlank()) {
            setIntent(Intent())
            vm.signInWithToken(token)
        }
    }
}

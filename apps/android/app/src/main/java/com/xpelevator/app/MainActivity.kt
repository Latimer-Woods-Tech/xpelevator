package com.xpelevator.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.lifecycle.viewmodel.compose.viewModel
import com.xpelevator.app.ui.XPElevatorScreen
import com.xpelevator.app.ui.theme.XPElevatorTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            XPElevatorTheme {
                val vm: XPElevatorViewModel = viewModel()
                val uiState by vm.uiState.collectAsState()
                XPElevatorScreen(
                    uiState = uiState,
                    onTokenInputChanged = vm::onTokenInputChanged,
                    onSignIn = vm::signInWithToken,
                    onRefresh = vm::refreshProfile,
                    onSignOut = vm::signOut
                )
            }
        }
    }
}

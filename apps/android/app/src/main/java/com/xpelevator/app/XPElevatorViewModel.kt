package com.xpelevator.app

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class XPElevatorUiState(
    val tokenInput: String = "",
    val isLoading: Boolean = false,
    val errorMessage: String? = null,
    val profile: MobileMeResponse? = null
) {
    val isAuthenticated: Boolean
        get() = profile != null
}

/**
 * Holds session and XP state in memory across configuration changes.
 * Tokens are kept strictly in memory and never serialized to saved instance state.
 */
class XPElevatorViewModel(
    private val apiClient: XPElevatorApiClient = XPElevatorApiClient(),
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val scopeOverride: CoroutineScope? = null
) : ViewModel() {

    private val activeScope: CoroutineScope
        get() = scopeOverride ?: viewModelScope

    private val _uiState = MutableStateFlow(XPElevatorUiState())
    val uiState: StateFlow<XPElevatorUiState> = _uiState.asStateFlow()

    // In-memory only: never persisted to saved instance state, SharedPreferences, or backups.
    private var activeBearerToken: String? = null

    fun hasActiveToken(): Boolean = activeBearerToken != null

    fun onTokenInputChanged(value: String) {
        _uiState.update { it.copy(tokenInput = value, errorMessage = null) }
    }

    fun clearError() {
        _uiState.update { it.copy(errorMessage = null) }
    }

    fun signInWithToken(rawToken: String = _uiState.value.tokenInput) {
        val trimmed = rawToken.trim()
        if (trimmed.isEmpty()) {
            _uiState.update { it.copy(errorMessage = "Enter a valid XPElevator mobile token") }
            return
        }
        loadProfile(token = trimmed, clearInputOnSuccess = true)
    }

    fun refreshProfile() {
        val token = activeBearerToken
        if (token.isNullOrBlank()) {
            _uiState.update { it.copy(errorMessage = "Sign in required") }
            return
        }
        loadProfile(token = token, clearInputOnSuccess = false)
    }

    fun signOut() {
        activeBearerToken = null
        _uiState.value = XPElevatorUiState()
    }

    private fun loadProfile(token: String, clearInputOnSuccess: Boolean) {
        activeScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            try {
                val me = withContext(ioDispatcher) {
                    apiClient.fetchMe(token)
                }
                activeBearerToken = token
                _uiState.update { current ->
                    current.copy(
                        tokenInput = if (clearInputOnSuccess) "" else current.tokenInput,
                        isLoading = false,
                        errorMessage = null,
                        profile = me
                    )
                }
            } catch (e: UnauthorizedException) {
                activeBearerToken = null
                _uiState.update {
                    it.copy(
                        isLoading = false,
                        profile = null,
                        errorMessage = e.message ?: "Session expired — please enter a fresh token"
                    )
                }
            } catch (e: Exception) {
                _uiState.update {
                    it.copy(
                        isLoading = false,
                        errorMessage = e.message ?: "Unable to connect to XPElevator"
                    )
                }
            }
        }
    }
}

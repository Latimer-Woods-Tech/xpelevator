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

data class RehearsalUiState(
    val isOpen: Boolean = false,
    val selectedPreset: SandboxScenarioPreset = SandboxScenarioPreset.ALL.first(),
    val messages: List<SandboxTurnMessage> = listOf(
        SandboxTurnMessage("customer", SandboxScenarioPreset.ALL.first().openingLine)
    ),
    val draft: String = "",
    val turn: Int = 0,
    val isSending: Boolean = false,
    val scorecard: SandboxScorecardResult? = null,
    val error: String? = null,
    val lastSpokenReply: String? = null,
    val lastNeuralMp3: ByteArray? = null
)

data class XPElevatorUiState(
    val tokenInput: String = "",
    val isLoading: Boolean = false,
    val errorMessage: String? = null,
    val profile: MobileMeResponse? = null,
    val rehearsal: RehearsalUiState = RehearsalUiState()
) {
    val isAuthenticated: Boolean
        get() = profile != null
}

class XPElevatorViewModel(
    private val apiClient: XPElevatorApiClient = XPElevatorApiClient(),
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val scopeOverride: CoroutineScope? = null
) : ViewModel() {

    private val activeScope: CoroutineScope
        get() = scopeOverride ?: viewModelScope

    private val _uiState = MutableStateFlow(XPElevatorUiState())
    val uiState: StateFlow<XPElevatorUiState> = _uiState.asStateFlow()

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

    fun deleteAccount() {
        val token = activeBearerToken
        if (token.isNullOrBlank()) {
            _uiState.update { it.copy(errorMessage = "Sign in required") }
            return
        }
        activeScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            try {
                withContext(ioDispatcher) {
                    apiClient.deleteAccount(token)
                }
                activeBearerToken = null
                _uiState.value = XPElevatorUiState()
            } catch (e: UnauthorizedException) {
                activeBearerToken = null
                _uiState.update {
                    it.copy(
                        isLoading = false,
                        profile = null,
                        errorMessage = e.message ?: "Session expired"
                    )
                }
            } catch (e: Exception) {
                _uiState.update {
                    it.copy(
                        isLoading = false,
                        errorMessage = e.message ?: "Could not delete account"
                    )
                }
            }
        }
    }

    fun openRehearsal() {
        val preset = _uiState.value.rehearsal.selectedPreset
        _uiState.update {
            it.copy(
                rehearsal = RehearsalUiState(
                    isOpen = true,
                    selectedPreset = preset,
                    messages = listOf(SandboxTurnMessage("customer", preset.openingLine)),
                    lastSpokenReply = preset.openingLine
                )
            )
        }
        prefetchNeuralVoice(preset.openingLine, preset.persona)
    }

    fun closeRehearsal() {
        _uiState.update { it.copy(rehearsal = it.rehearsal.copy(isOpen = false, lastSpokenReply = null, lastNeuralMp3 = null)) }
    }

    fun selectRehearsalPreset(preset: SandboxScenarioPreset) {
        _uiState.update {
            it.copy(
                rehearsal = RehearsalUiState(
                    isOpen = true,
                    selectedPreset = preset,
                    messages = listOf(SandboxTurnMessage("customer", preset.openingLine)),
                    lastSpokenReply = preset.openingLine
                )
            )
        }
        prefetchNeuralVoice(preset.openingLine, preset.persona)
    }

    fun onRehearsalDraftChanged(text: String) {
        _uiState.update { it.copy(rehearsal = it.rehearsal.copy(draft = text, error = null)) }
    }

    fun sendRehearsalTurn(overrideText: String? = null) {
        val current = _uiState.value.rehearsal
        val message = (overrideText ?: current.draft).trim()
        if (message.isEmpty() || current.isSending || current.scorecard != null) return

        val historySnapshot = current.messages
        _uiState.update {
            it.copy(
                rehearsal = current.copy(
                    messages = historySnapshot + SandboxTurnMessage("user", message),
                    draft = "",
                    isSending = true,
                    error = null,
                    lastSpokenReply = null,
                    lastNeuralMp3 = null
                )
            )
        }

        activeScope.launch {
            try {
                val result = withContext(ioDispatcher) {
                    apiClient.runSandboxTurn(
                        scenarioId = current.selectedPreset.id,
                        message = message,
                        history = historySnapshot
                    )
                }
                val mp3 = if (result.scorecard == null) {
                    withContext(ioDispatcher) {
                        apiClient.synthesizeSpeech(
                            bearerToken = activeBearerToken,
                            text = result.reply,
                            persona = current.selectedPreset.persona
                        )
                    }
                } else {
                    null
                }
                _uiState.update { state ->
                    val r = state.rehearsal
                    state.copy(
                        rehearsal = r.copy(
                            messages = r.messages + SandboxTurnMessage("customer", result.reply),
                            turn = result.turn,
                            isSending = false,
                            scorecard = result.scorecard,
                            lastSpokenReply = if (result.scorecard == null) result.reply else null,
                            lastNeuralMp3 = mp3
                        )
                    )
                }
            } catch (e: Exception) {
                _uiState.update { state ->
                    state.copy(
                        rehearsal = state.rehearsal.copy(
                            messages = historySnapshot,
                            draft = message,
                            isSending = false,
                            error = e.message ?: "Could not reach rehearsal server"
                        )
                    )
                }
            }
        }
    }

    fun submitRecordedAudio(audioBytes: ByteArray) {
        if (audioBytes.isEmpty()) return
        val token = activeBearerToken
        if (token.isNullOrBlank()) {
            _uiState.update {
                it.copy(
                    rehearsal = it.rehearsal.copy(
                        error = "Sign in with a Voice seat to use microphone transcription, or type your reply below."
                    )
                )
            }
            return
        }
        activeScope.launch {
            _uiState.update { it.copy(rehearsal = it.rehearsal.copy(isSending = true, error = null)) }
            val transcript = withContext(ioDispatcher) {
                apiClient.transcribeAudio(token, audioBytes, "audio/mp4")
            }
            _uiState.update { it.copy(rehearsal = it.rehearsal.copy(isSending = false)) }
            if (!transcript.isNullOrBlank()) {
                sendRehearsalTurn(overrideText = transcript)
            } else {
                _uiState.update {
                    it.copy(
                        rehearsal = it.rehearsal.copy(
                            error = "Could not transcribe audio (requires an active Voice seat). Type your reply below."
                        )
                    )
                }
            }
        }
    }

    private fun prefetchNeuralVoice(text: String, persona: String) {
        val token = activeBearerToken ?: return
        activeScope.launch {
            val mp3 = withContext(ioDispatcher) {
                apiClient.synthesizeSpeech(token, text, persona)
            }
            if (mp3 != null) {
                _uiState.update { state ->
                    if (state.rehearsal.isOpen && state.rehearsal.lastSpokenReply == text) {
                        state.copy(rehearsal = state.rehearsal.copy(lastNeuralMp3 = mp3))
                    } else {
                        state
                    }
                }
            }
        }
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

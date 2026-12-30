import SwiftUI

public struct NativeRehearsalView: View {
    @Environment(\.dismiss) private var dismiss
    @StateObject private var speaker = NativeSpeechSpeaker()
    @StateObject private var recorder = NativeAudioRecorder()

    private let apiClient: XPElevatorApiClient

    @State private var selectedScenario: SandboxScenarioPreset = SandboxScenarioPreset.allPresets[0]
    @State private var isShowingBreath = true
    @State private var messages: [SandboxMessage] = []
    @State private var draftMessage = ""
    @State private var completedTurns = 0
    @State private var maxTurns = 3
    @State private var isSending = false
    @State private var scorecard: SandboxScorecard?
    @State private var errorMessage: String?
    @State private var voiceEnabled = true

    public init(apiClient: XPElevatorApiClient = XPElevatorApiClient()) {
        self.apiClient = apiClient
    }

    public var body: some View {
        ZStack {
            XPElevatorTheme.shaftBackgroundGradient
                .ignoresSafeArea()

            VStack(spacing: 0) {
                topBar
                scenarioSelectorRow

                if isShowingBreath {
                    ThresholdBreathView(
                        scenarioLabel: selectedScenario.label,
                        customerName: selectedScenario.customerName,
                        onComplete: {
                            isShowingBreath = false
                            if voiceEnabled {
                                Task { await speakCustomerLine(selectedScenario.openingLine) }
                            }
                        }
                    )
                } else if let card = scorecard {
                    scorecardScrollView(card)
                } else {
                    rehearsalConversationBody
                }
            }
        }
        .onAppear {
            if messages.isEmpty {
                messages = [SandboxMessage(role: "customer", content: selectedScenario.openingLine)]
            }
        }
        .onDisappear {
            speaker.bargeInStop()
            recorder.cancelRecording()
        }
        .onChange(of: draftMessage) { newValue in
            if !newValue.isEmpty && speaker.isSpeaking {
                speaker.bargeInStop()
            }
        }
    }

    private var topBar: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text("REHEARSAL ROOM")
                    .font(.system(size: 11, weight: .bold, design: .monospaced))
                    .tracking(1.6)
                    .foregroundStyle(XPElevatorTheme.ascentGradient)
                Text(scorecard != nil ? "Round Complete" : "Turn \(min(completedTurns + 1, maxTurns)) of \(maxTurns)")
                    .font(.subheadline.bold())
                    .foregroundColor(XPElevatorTheme.textPrimary)
            }

            Spacer()

            Button {
                voiceEnabled.toggle()
                if !voiceEnabled {
                    speaker.bargeInStop()
                }
            } label: {
                HStack(spacing: 5) {
                    Image(systemName: voiceEnabled ? "speaker.wave.2.fill" : "speaker.slash.fill")
                    Text(voiceEnabled ? "Voice On" : "Muted")
                }
                .font(.caption.weight(.semibold))
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .background(XPElevatorTheme.cardSurface)
                .foregroundColor(voiceEnabled ? XPElevatorTheme.electricCyan : XPElevatorTheme.textMuted)
                .overlay(
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .stroke(XPElevatorTheme.borderIndigo, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            }

            Button {
                speaker.bargeInStop()
                dismiss()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundColor(XPElevatorTheme.textSecondary)
                    .frame(width: 32, height: 32)
                    .background(XPElevatorTheme.cardSurface)
                    .clipShape(Circle())
            }
            .accessibilityLabel("Close rehearsal room")
        }
        .padding(.horizontal, 16)
        .padding(.top, 12)
        .padding(.bottom, 10)
    }

    private var scenarioSelectorRow: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(SandboxScenarioPreset.allPresets) { preset in
                    let isSelected = preset.id == selectedScenario.id
                    Button {
                        selectScenario(preset)
                    } label: {
                        HStack(spacing: 6) {
                            Text(preset.shortLabel)
                                .font(.caption.weight(.bold))
                            Text(preset.badge)
                                .font(.system(size: 10, weight: .semibold, design: .monospaced))
                                .padding(.horizontal, 6)
                                .padding(.vertical, 2)
                                .background(
                                    isSelected
                                        ? XPElevatorTheme.deepIndigo.opacity(0.25)
                                        : XPElevatorTheme.deepIndigo
                                )
                                .clipShape(Capsule())
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 8)
                        .background(
                            isSelected
                                ? AnyShapeStyle(XPElevatorTheme.ascentGradient)
                                : AnyShapeStyle(XPElevatorTheme.cardSurface)
                        )
                        .foregroundColor(isSelected ? XPElevatorTheme.deepIndigo : XPElevatorTheme.textPrimary)
                        .overlay(
                            Capsule()
                                .stroke(isSelected ? Color.clear : XPElevatorTheme.borderIndigo, lineWidth: 1)
                        )
                        .clipShape(Capsule())
                    }
                    .disabled(isSending)
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 10)
        }
    }

    private var rehearsalConversationBody: some View {
        VStack(spacing: 0) {
            customerBriefBanner

            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 12) {
                        ForEach(messages) { message in
                            messageBubble(message)
                        }

                        if isSending {
                            typingIndicatorBubble
                        }

                        Color.clear
                            .frame(height: 1)
                            .id("bottom-anchor")
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                }
                .onChange(of: messages.count) { _ in
                    withAnimation(.easeOut(duration: 0.2)) {
                        proxy.scrollTo("bottom-anchor", anchor: .bottom)
                    }
                }
                .onChange(of: isSending) { _ in
                    withAnimation(.easeOut(duration: 0.2)) {
                        proxy.scrollTo("bottom-anchor", anchor: .bottom)
                    }
                }
            }

            if let errorMessage = errorMessage {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .foregroundColor(XPElevatorTheme.alertCoral)
                    Text(errorMessage)
                        .font(.caption.weight(.medium))
                        .foregroundColor(XPElevatorTheme.textPrimary)
                    Spacer()
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .background(XPElevatorTheme.alertCoral.opacity(0.16))
                .padding(.horizontal, 16)
                .padding(.bottom, 6)
            }

            if speaker.isSpeaking {
                bargeInBar
            }

            composerBar
        }
    }

    private var customerBriefBanner: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(selectedScenario.customerName)
                    .font(.subheadline.bold())
                    .foregroundColor(XPElevatorTheme.textPrimary)
                Text("·")
                    .foregroundColor(XPElevatorTheme.textMuted)
                Text(selectedScenario.customerRole)
                    .font(.caption)
                    .foregroundColor(XPElevatorTheme.textSecondary)
                    .lineLimit(1)
                Spacer()
            }
            Text(selectedScenario.context)
                .font(.caption)
                .foregroundColor(XPElevatorTheme.textMuted)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(XPElevatorTheme.shaftSurface)
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(XPElevatorTheme.borderIndigo, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .padding(.horizontal, 16)
        .padding(.bottom, 4)
    }

    private func messageBubble(_ message: SandboxMessage) -> some View {
        let isUser = message.role == "user"
        return HStack {
            if isUser { Spacer(minLength: 36) }

            VStack(alignment: .leading, spacing: 5) {
                Text(isUser ? "YOU" : selectedScenario.customerName.uppercased())
                    .font(.system(size: 10, weight: .bold, design: .monospaced))
                    .tracking(1.2)
                    .foregroundColor(isUser ? XPElevatorTheme.deepIndigo.opacity(0.75) : XPElevatorTheme.electricCyan)

                Text(message.content)
                    .font(.subheadline)
                    .foregroundColor(isUser ? XPElevatorTheme.deepIndigo : XPElevatorTheme.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(13)
            .background(
                isUser
                    ? AnyShapeStyle(XPElevatorTheme.ascentGradient)
                    : AnyShapeStyle(XPElevatorTheme.cardSurface)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .stroke(isUser ? Color.clear : XPElevatorTheme.borderIndigo, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))

            if !isUser { Spacer(minLength: 36) }
        }
    }

    private var typingIndicatorBubble: some View {
        HStack(spacing: 8) {
            ProgressView()
                .tint(XPElevatorTheme.electricCyan)
                .scaleEffect(0.85)
            Text("\(selectedScenario.customerName) is responding…")
                .font(.caption.weight(.medium))
                .foregroundColor(XPElevatorTheme.textSecondary)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(XPElevatorTheme.cardSurface)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    private var bargeInBar: some View {
        HStack {
            HStack(spacing: 6) {
                Image(systemName: "waveform")
                    .foregroundColor(XPElevatorTheme.electricCyan)
                Text("\(selectedScenario.customerName) is speaking")
                    .font(.caption.weight(.medium))
                    .foregroundColor(XPElevatorTheme.textSecondary)
            }

            Spacer()

            Button {
                speaker.bargeInStop()
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "hand.raised.fill")
                    Text("Interrupt")
                        .fontWeight(.bold)
                }
                .font(.caption)
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(XPElevatorTheme.alertCoral)
                .foregroundColor(XPElevatorTheme.deepIndigo)
                .clipShape(Capsule())
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .background(XPElevatorTheme.shaftSurface)
    }

    private var composerBar: some View {
        HStack(alignment: .bottom, spacing: 10) {
            Button {
                Task { await togglePushToTalk() }
            } label: {
                Image(systemName: recorder.isRecording ? "stop.fill" : "mic.fill")
                    .font(.system(size: 16, weight: .bold))
                    .frame(width: 42, height: 42)
                    .background(
                        recorder.isRecording
                            ? AnyShapeStyle(XPElevatorTheme.alertCoral)
                            : AnyShapeStyle(XPElevatorTheme.cardSurface)
                    )
                    .foregroundColor(recorder.isRecording ? XPElevatorTheme.deepIndigo : XPElevatorTheme.electricCyan)
                    .overlay(
                        Circle()
                            .stroke(XPElevatorTheme.borderIndigo, lineWidth: 1)
                    )
                    .clipShape(Circle())
            }
            .disabled(isSending || scorecard != nil)
            .accessibilityLabel(recorder.isRecording ? "Stop recording and send" : "Speak response")

            TextField("Speak or type your response…", text: $draftMessage, axis: .vertical)
                .lineLimit(1...4)
                .font(.subheadline)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(XPElevatorTheme.deepIndigo)
                .foregroundColor(XPElevatorTheme.textPrimary)
                .overlay(
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .stroke(XPElevatorTheme.borderIndigo, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))

            Button {
                Task { await sendCurrentDraft() }
            } label: {
                Image(systemName: "arrow.up")
                    .font(.system(size: 16, weight: .bold))
                    .frame(width: 42, height: 42)
                    .background(canSend ? AnyShapeStyle(XPElevatorTheme.ascentGradient) : AnyShapeStyle(XPElevatorTheme.cardSurface))
                    .foregroundColor(canSend ? XPElevatorTheme.deepIndigo : XPElevatorTheme.textMuted)
                    .clipShape(Circle())
            }
            .disabled(!canSend)
            .accessibilityLabel("Send response")
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(XPElevatorTheme.shaftSurface)
    }

    private var canSend: Bool {
        !draftMessage.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !isSending && scorecard == nil
    }

    private func scorecardScrollView(_ card: SandboxScorecard) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(alignment: .top) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("WEIGHTED RUBRIC SCORECARD")
                            .font(.system(size: 11, weight: .bold, design: .monospaced))
                            .tracking(1.6)
                            .foregroundColor(XPElevatorTheme.electricCyan)
                        Text(selectedScenario.label)
                            .font(.title3.bold())
                            .foregroundColor(XPElevatorTheme.textPrimary)
                        Text("3-turn native customer drill")
                            .font(.caption)
                            .foregroundColor(XPElevatorTheme.textSecondary)
                    }

                    Spacer()

                    VStack(alignment: .trailing, spacing: 2) {
                        Text(String(format: "%.1f", card.overallScore))
                            .font(XPElevatorTheme.geometricNumeralFont(size: 44))
                            .foregroundStyle(XPElevatorTheme.ascentGradient)
                        Text("/ 10.0")
                            .font(.caption.monospaced().bold())
                            .foregroundColor(XPElevatorTheme.textMuted)
                    }
                }
                .padding(18)
                .background(XPElevatorTheme.shaftSurface)
                .overlay(
                    RoundedRectangle(cornerRadius: 18, style: .continuous)
                        .stroke(XPElevatorTheme.borderIndigo, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))

                VStack(alignment: .leading, spacing: 14) {
                    Text("CRITERIA BREAKDOWN")
                        .font(.system(size: 11, weight: .bold, design: .monospaced))
                        .tracking(1.5)
                        .foregroundColor(XPElevatorTheme.electricViolet)

                    ForEach(card.criteriaScores) { criterion in
                        criterionRow(criterion)
                    }
                }
                .padding(18)
                .background(XPElevatorTheme.shaftSurface)
                .overlay(
                    RoundedRectangle(cornerRadius: 18, style: .continuous)
                        .stroke(XPElevatorTheme.borderIndigo, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))

                insightCard(
                    eyebrow: "TURNING-POINT LINE",
                    eyebrowColor: XPElevatorTheme.electricCyan,
                    bodyText: "“\(card.turningPointQuote)”"
                )

                insightCard(
                    eyebrow: "NEXT-ROUND TIP",
                    eyebrowColor: XPElevatorTheme.electricViolet,
                    bodyText: card.nextStepTip
                )

                Button {
                    resetDrill(showBreath: true)
                } label: {
                    HStack {
                        Image(systemName: "arrow.counterclockwise")
                        Text("Run Another Drill")
                            .fontWeight(.semibold)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 14)
                    .background(XPElevatorTheme.ascentGradient)
                    .foregroundColor(XPElevatorTheme.deepIndigo)
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
            }
            .padding(16)
        }
    }

    private func criterionRow(_ criterion: SandboxCriterionScore) -> some View {
        let fraction = min(max(criterion.score / 10.0, 0.0), 1.0)
        return VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(criterion.label)
                    .font(.subheadline.bold())
                    .foregroundColor(XPElevatorTheme.textPrimary)
                Spacer()
                Text("\(criterion.weight)%")
                    .font(.system(size: 10, weight: .bold, design: .monospaced))
                    .foregroundColor(XPElevatorTheme.textMuted)
                Text(String(format: "%.1f", criterion.score))
                    .font(XPElevatorTheme.geometricNumeralFont(size: 15))
                    .foregroundColor(XPElevatorTheme.electricCyan)
            }

            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule()
                        .fill(XPElevatorTheme.deepIndigo)
                        .frame(height: 8)
                    Capsule()
                        .fill(XPElevatorTheme.ascentGradient)
                        .frame(width: max(8, geo.size.width * fraction), height: 8)
                }
            }
            .frame(height: 8)

            Text(criterion.feedback)
                .font(.caption)
                .foregroundColor(XPElevatorTheme.textSecondary)
        }
    }

    private func insightCard(eyebrow: String, eyebrowColor: Color, bodyText: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(eyebrow)
                .font(.system(size: 11, weight: .bold, design: .monospaced))
                .tracking(1.5)
                .foregroundColor(eyebrowColor)
            Text(bodyText)
                .font(.subheadline)
                .foregroundColor(XPElevatorTheme.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(XPElevatorTheme.cardSurface)
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(XPElevatorTheme.borderIndigo, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private func selectScenario(_ preset: SandboxScenarioPreset) {
        guard preset.id != selectedScenario.id else { return }
        selectedScenario = preset
        resetDrill(showBreath: isShowingBreath)
    }

    private func resetDrill(showBreath: Bool) {
        speaker.bargeInStop()
        isShowingBreath = showBreath
        messages = [SandboxMessage(role: "customer", content: selectedScenario.openingLine)]
        draftMessage = ""
        completedTurns = 0
        scorecard = nil
        errorMessage = nil
        if !showBreath && voiceEnabled {
            Task { await speakCustomerLine(selectedScenario.openingLine) }
        }
    }

    private var inferredPersona: String {
        switch selectedScenario.id {
        case "angry-churn":
            return "angry"
        case "price-shock", "skeptical-client":
            return "skeptical"
        default:
            return "default"
        }
    }

    @MainActor
    private func speakCustomerLine(_ text: String) async {
        guard voiceEnabled else { return }
        if let mp3 = try? await apiClient.synthesizeSpeech(text: text, persona: inferredPersona) {
            speaker.playNeuralAudioOrFallback(data: mp3, fallbackText: text)
        } else {
            speaker.speak(text)
        }
    }

    @MainActor
    private func togglePushToTalk() async {
        if recorder.isRecording {
            guard let audioData = recorder.stopAndConsumeAudio(), !audioData.isEmpty else {
                return
            }
            isSending = true
            errorMessage = nil
            do {
                let transcript = try await apiClient.transcribeAudio(audioData: audioData, mimeType: "audio/mp4")
                isSending = false
                if !transcript.isEmpty {
                    draftMessage = transcript
                    await sendCurrentDraft()
                } else {
                    errorMessage = "No speech detected. Try speaking closer to the microphone."
                }
            } catch {
                isSending = false
                errorMessage = "Voice transcription requires a signed-in Voice seat. You can still type your reply below."
            }
        } else {
            speaker.bargeInStop()
            errorMessage = nil
            let started = await recorder.startRecording()
            if !started {
                errorMessage = "Microphone permission is off. Enable microphone access in Settings or type your reply."
            }
        }
    }

    @MainActor
    private func sendCurrentDraft() async {
        let trimmed = draftMessage.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !isSending, scorecard == nil else { return }

        speaker.bargeInStop()
        errorMessage = nil

        let historySnapshot = messages
        let userMessage = SandboxMessage(role: "user", content: trimmed)
        messages.append(userMessage)
        draftMessage = ""
        isSending = true
        defer { isSending = false }

        do {
            let response = try await apiClient.runSandboxTurn(
                scenarioId: selectedScenario.id,
                message: trimmed,
                history: historySnapshot
            )
            completedTurns = response.turn
            maxTurns = response.maxTurns
            messages.append(SandboxMessage(role: "customer", content: response.reply))

            if let card = response.scorecard {
                scorecard = card
            } else if voiceEnabled {
                await speakCustomerLine(response.reply)
            }
        } catch let apiError as XPElevatorApiError {
            messages = historySnapshot
            draftMessage = trimmed
            errorMessage = apiError.errorDescription ?? "Could not reach xpelevator.com. Please try again."
        } catch {
            messages = historySnapshot
            draftMessage = trimmed
            errorMessage = "Could not reach xpelevator.com. Please try again."
        }
    }
}

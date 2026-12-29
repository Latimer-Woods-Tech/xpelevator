import AVFoundation
import Combine
import Foundation

@MainActor
public final class NativeAudioRecorder: NSObject, ObservableObject {
    @Published public private(set) var isRecording = false

    private var recorder: AVAudioRecorder?
    private var activeTempURL: URL?

    public func startRecording() async -> Bool {
        let session = AVAudioSession.sharedInstance()
        let granted: Bool = await withCheckedContinuation { continuation in
            session.requestRecordPermission { allowed in
                continuation.resume(returning: allowed)
            }
        }
        guard granted else { return false }

        do {
            try session.setCategory(.playAndRecord, mode: .spokenAudio, options: [.defaultToSpeaker, .allowBluetooth])
            try session.setActive(true, options: .notifyOthersOnDeactivation)

            let tempURL = FileManager.default.temporaryDirectory
                .appendingPathComponent("xp-ephemeral-\(UUID().uuidString).m4a")
            let settings: [String: Any] = [
                AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
                AVSampleRateKey: 16_000,
                AVNumberOfChannelsKey: 1,
                AVEncoderAudioQualityKey: AVAudioQuality.medium.rawValue
            ]

            let rec = try AVAudioRecorder(url: tempURL, settings: settings)
            rec.prepareToRecord()
            guard rec.record() else {
                try? FileManager.default.removeItem(at: tempURL)
                return false
            }
            self.recorder = rec
            self.activeTempURL = tempURL
            self.isRecording = true
            return true
        } catch {
            cleanupTempFile()
            return false
        }
    }

    public func stopAndConsumeAudio() -> Data? {
        guard let rec = recorder, let url = activeTempURL else {
            isRecording = false
            return nil
        }
        rec.stop()
        recorder = nil
        isRecording = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        defer { cleanupTempFile() }
        return try? Data(contentsOf: url)
    }

    public func cancelRecording() {
        recorder?.stop()
        recorder = nil
        isRecording = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        cleanupTempFile()
    }

    private func cleanupTempFile() {
        if let url = activeTempURL {
            try? FileManager.default.removeItem(at: url)
            activeTempURL = nil
        }
    }
}

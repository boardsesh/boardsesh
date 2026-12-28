import AVFoundation
import ExpoModulesCore
import Foundation
import UIKit
import VideoIntakeModulePod

public final class AttemptStorageModule: Module {
    // In the background a continued processing task keeps the app running (modules/background-work), and Vision then
    // reads on a processor the app may use there. In front it decides by itself, as it always did.
    private let scanner = EndingScanner(compute: {
        PoseCompute.choose(isBackground: UIApplication.shared.applicationState == .background)
    })
    private let transfers = DispatchQueue(label: "com.boardsesh.attempt-storage", qos: .utility)

    public func definition() -> ModuleDefinition {
        Name("BoardseshAttemptStorage")

        Function("readFinishMemory") { FinishMemory.read() }

        // Give the review a chance to pause before opening another asset in Photos.
        Function("endingNeedsCooling") { ProcessInfo.processInfo.thermalState == .critical }
        // A read that started in front stops here and says so: the rest of it would be on another processor.
        OnAppEntersBackground { self.scanner.appEnteredBackground() }
        Function("reserveEnding") { self.scanner.reserve() }
        Function("cancelEnding") { (token: String) in self.scanner.cancel(token) }
        AsyncFunction("reviewTurns") {
            (token: String, owner: String, id: String, opening: String?) async -> [String: Double] in
            guard let task = self.scanner.start(token, operation: {
                if let opening {
                    guard let asset = OpenVideos.shared.asset(for: opening) else { throw AttemptFailure.permission }
                    return try await AttemptTurns.review(asset)
                }
                let url = try AttemptEnding.localMovie(AttemptFiles(owner: owner), id: id)
                return try await AttemptTurns.review(AVURLAsset(url: url))
            }) else { return ["unavailable": 1] }
            defer { self.scanner.cancel(token) }
            return await self.scanner.result(for: task, token: token)
        }
        AsyncFunction("reviewEnding") { (token: String, owner: String, id: String) async -> [String: Double] in
            guard let task = self.scanner.start(token, owner: owner, id: id) else { return ["unavailable": 1] }
            defer { self.scanner.cancel(token) }
            return await self.scanner.result(for: task, token: token)
        }
        AsyncFunction("reviewOpenEnding") { (token: String, uri: String) async -> [String: Double] in
            // Only a live Photos opening can authorize a read. Never open a path from JS.
            guard let task = self.scanner.start(token, operation: {
                guard let asset = OpenVideos.shared.asset(for: uri) else { throw AttemptFailure.permission }
                return try await AttemptEnding.reviewOpened(asset)
            }) else { return ["unavailable": 1] }
            defer { self.scanner.cancel(token) }
            return await self.scanner.result(for: task, token: token)
        }

        AsyncFunction("directory") { (owner: String, promise: Promise) in
            self.perform(owner, promise, local: true) { $0.directory.absoluteString }
        }

        AsyncFunction("checksum") { (owner: String, uri: String, promise: Promise) in
            self.perform(owner, promise, local: true) { try AttemptFiles.checksum($0.local(uri)) }
        }

        AsyncFunction("connect") { (owner: String, promise: Promise) in
            self.perform(owner, promise) {
                _ = try AttemptCloud($0, connecting: true)
                return true
            }
        }

        AsyncFunction("disconnect") { (owner: String, promise: Promise) in
            self.perform(owner, promise) {
                if FileManager.default.fileExists(atPath: $0.identity.path) {
                    try FileManager.default.removeItem(at: $0.identity)
                }
                return nil
            }
        }

        AsyncFunction("list") { (owner: String, promise: Promise) in
            self.perform(owner, promise) { try AttemptCloud($0).list() }
        }

        AsyncFunction("put") { (owner: String, name: String, uri: String, promise: Promise) in
            self.perform(owner, promise) {
                try AttemptCloud($0).put(name, from: $0.local(uri))
                return nil
            }
        }

        AsyncFunction("get") { (owner: String, name: String, uri: String, promise: Promise) in
            self.perform(owner, promise) {
                try AttemptCloud($0).get(name, to: $0.local(uri))
                return nil
            }
        }

        AsyncFunction("remove") { (owner: String, name: String, promise: Promise) in
            self.perform(owner, promise) {
                try AttemptCloud($0).remove(name)
                return nil
            }
        }
    }

    private func perform(_ owner: String, _ promise: Promise, local: Bool = false,
                         operation: @escaping (AttemptFiles) throws -> Any?) {
        let queue = local ? DispatchQueue.global(qos: .userInitiated) : transfers
        queue.async {
            do { promise.resolve(try operation(AttemptFiles(owner: owner))) }
            catch {
                let code = AttemptFailure.classify(error).rawValue
                promise.reject(code, "Attempt storage unavailable")
            }
        }
    }
}

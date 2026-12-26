import ExpoModulesCore
import Foundation

public final class AttemptLinksModule: Module {
    // Not the queue of AttemptStorageModule, where a video can take minutes.
    private let transfers = DispatchQueue(label: "com.boardsesh.attempt-links", qos: .utility)

    public func definition() -> ModuleDefinition {
        Name("BoardseshAttemptLinks")

        AsyncFunction("connect") { (owner: String, promise: Promise) in
            self.perform(owner, promise) {
                _ = try AttemptLinks($0, connecting: true)
                return nil
            }
        }

        AsyncFunction("disconnect") { (owner: String, promise: Promise) in
            self.perform(owner, promise) {
                try AttemptLinks.disconnect($0)
                return nil
            }
        }

        AsyncFunction("list") { (owner: String, promise: Promise) in
            self.perform(owner, promise) {
                let (files, trouble) = try AttemptLinks($0).list()
                return [
                    "files": files.map { file -> [String: Any] in
                        [
                            "name": file.name,
                            "changed": (file.changed.timeIntervalSince1970 * 1000).rounded(.down),
                            "unsettled": file.unsettled,
                        ]
                    },
                    "trouble": trouble.map { $0.rawValue as Any } ?? NSNull(),
                ] as [String: Any]
            }
        }

        AsyncFunction("readRecords") { (owner: String, names: [String], waitMs: Int, promise: Promise) in
            self.perform(owner, promise) {
                let (records, pending) = try AttemptLinks($0).read(names, within: Double(waitMs) / 1000)
                return [
                    "records": records.map { record -> [String: Any] in
                        [
                            "name": record.name,
                            "versions": record.versions.map {
                                ["id": $0.id, "text": $0.text.map { $0 as Any } ?? NSNull()]
                            },
                        ]
                    },
                    "pending": pending,
                ] as [String: Any]
            }
        }

        AsyncFunction("writeRecord") { (owner: String, name: String, text: String, seen: [String], promise: Promise) in
            self.perform(owner, promise) { try AttemptLinks($0).write(name, text, seen: seen) }
        }

        AsyncFunction("settleRecord") { (owner: String, name: String, seen: [String], promise: Promise) in
            self.perform(owner, promise) {
                try AttemptLinks($0).settle(name, seen: seen)
                return nil
            }
        }

        AsyncFunction("putStill") { (owner: String, name: String, uri: String, promise: Promise) in
            self.perform(owner, promise) {
                try AttemptLinks($0).putStill(name, from: $0.local(uri))
                return nil
            }
        }

        AsyncFunction("getStills") { (owner: String, uris: [String: String], waitMs: Int, promise: Promise) in
            self.perform(owner, promise) { files in
                let destinations = try uris.mapValues { try files.local($0) }
                return try AttemptLinks(files).getStills(destinations, within: Double(waitMs) / 1000)
            }
        }

        AsyncFunction("removeStill") { (owner: String, name: String, promise: Promise) in
            self.perform(owner, promise) {
                try AttemptLinks($0).removeStill(name)
                return nil
            }
        }
    }

    private func perform(_ owner: String, _ promise: Promise, operation: @escaping (AttemptFiles) throws -> Any?) {
        transfers.async {
            do { promise.resolve(try operation(AttemptFiles(owner: owner))) }
            catch { promise.reject(AttemptFailure.classify(error).rawValue, "Attempt links unavailable") }
        }
    }
}

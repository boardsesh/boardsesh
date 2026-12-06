import Foundation

/// The module holds its join-state lock while reserving, attaching, or removing a
/// request. Removed cancellations are invoked outside the lock.
final class HotspotRequestRegistry {
    private enum Entry {
        case reserved
        case active(() -> Void)
    }
    private var entries: [String: Entry] = [:]

    func reserve() -> String {
        let id = UUID().uuidString
        entries[id] = .reserved
        return id
    }

    func contains(_ id: String) -> Bool { entries[id] != nil }

    func attach(_ id: String, cancel: @escaping () -> Void) -> Bool {
        guard case .reserved? = entries[id] else { return false }
        entries[id] = .active(cancel)
        return true
    }

    func remove(_ id: String) -> (() -> Void)? {
        guard case .active(let cancel)? = entries.removeValue(forKey: id) else { return nil }
        return cancel
    }

    func removeAll() -> [() -> Void] {
        let cancellations = entries.values.compactMap { entry -> (() -> Void)? in
            guard case .active(let cancel) = entry else { return nil }
            return cancel
        }
        entries.removeAll()
        return cancellations
    }
}

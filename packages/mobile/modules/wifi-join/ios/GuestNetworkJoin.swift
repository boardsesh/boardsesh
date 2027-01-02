import Foundation

/// What a guest join settles to. The raw values are the JS outcomes (src/guest.ts).
enum GuestJoinOutcome: String {
    case joined
    case alreadyJoined = "already-joined"
    case declined
    /// A name or password no network could have; iOS asked nothing.
    case invalid
    /// iOS kept the network, but the phone wasn't seen on it in time.
    case notConfirmed = "not-confirmed"
    case failed
}

/// What iOS answers to a request to add a network.
enum GuestConfigurationAnswer {
    /// Kept. iOS says this before the phone is on the network, or without it ever getting there.
    case kept
    case alreadyOnIt
    case declined
    case invalid
    case failed
}

/// The network the phone is on. `accessPoint` is its BSSID, as iOS spells it.
struct CurrentGuestNetwork: Equatable {
    let ssid: String
    let accessPoint: String?
}

/// The system calls a guest join needs, so its steps run on a Mac in tests. Every completion is called on the
/// caller's queue.
protocol GuestNetworkSystem: AnyObject {
    /// The network the phone is on, or nil when there is none or iOS won't say.
    func currentNetwork(_ completion: @escaping (CurrentGuestNetwork?) -> Void)
    func keep(ssid: String, passphrase: String?, completion: @escaping (GuestConfigurationAnswer) -> Void)
    func after(_ seconds: TimeInterval, _ work: @escaping () -> Void)
    func now() -> Date
}

/// Joins a gym's guest Wi-Fi and leaves it on the phone. Beside the hotspot join, which drops its network again.
/// One at a time: a newer join ends the older one. Main queue only.
///
/// A network that was kept but not seen in time is left alone: the phone may still get there, and asking again
/// replaces the password.
final class GuestNetworkJoin {
    static let pollSeconds: TimeInterval = 0.5
    /// iOS may not answer at all. Silence for this long is the same as no name.
    static let readSeconds: TimeInterval = 3

    /// The access point comes with the two outcomes that saw the phone on the network.
    typealias Completion = (GuestJoinOutcome, _ accessPoint: String?) -> Void

    private let system: GuestNetworkSystem
    private var generation = 0
    private var pending: Completion?

    init(system: GuestNetworkSystem) {
        self.system = system
    }

    func join(
        ssid: String, passphrase: String?, confirmWithin seconds: TimeInterval,
        completion: @escaping Completion
    ) {
        cancel()
        let current = generation
        pending = completion
        read(generation: current) { [weak self] network in
            guard let self = self else { return }
            // No question for a network the phone is already on.
            if let network = network, network.ssid == ssid {
                self.settle(.alreadyJoined, accessPoint: network.accessPoint)
                return
            }
            self.system.keep(ssid: ssid, passphrase: passphrase) { [weak self] answer in
                guard let self = self, self.generation == current else { return }
                switch answer {
                case .kept:
                    self.confirm(ssid: ssid, generation: current, deadline: self.system.now().addingTimeInterval(seconds))
                case .alreadyOnIt: self.settle(.alreadyJoined)
                case .declined: self.settle(.declined)
                case .invalid: self.settle(.invalid)
                case .failed: self.settle(.failed)
                }
            }
        }
    }

    /// Ends a join still under way. What iOS already kept stays.
    func cancel() {
        generation += 1
        settle(.failed)
    }

    /// The current network, or nil when iOS says nothing in time. Calls back once, and never for a join that has ended.
    private func read(generation current: Int, _ completion: @escaping (CurrentGuestNetwork?) -> Void) {
        var isAnswered = false
        let answer = { [weak self] (network: CurrentGuestNetwork?) in
            guard let self = self, self.generation == current, !isAnswered else { return }
            isAnswered = true
            completion(network)
        }
        system.currentNetwork(answer)
        if !isAnswered {
            system.after(Self.readSeconds) { answer(nil) }
        }
    }

    private func confirm(ssid: String, generation current: Int, deadline: Date) {
        read(generation: current) { [weak self] network in
            guard let self = self else { return }
            if let network = network, network.ssid == ssid {
                self.settle(.joined, accessPoint: network.accessPoint)
            } else if self.system.now() >= deadline {
                self.settle(.notConfirmed)
            } else {
                self.system.after(Self.pollSeconds) { [weak self] in
                    guard let self = self, self.generation == current else { return }
                    self.confirm(ssid: ssid, generation: current, deadline: deadline)
                }
            }
        }
    }

    private func settle(_ outcome: GuestJoinOutcome, accessPoint: String? = nil) {
        let completion = pending
        pending = nil
        completion?(outcome, accessPoint)
    }
}

import Foundation
import NetworkExtension

/// GuestNetworkSystem on the phone. Nothing here logs: a name and a password pass through.
final class HotspotGuestNetworkSystem: GuestNetworkSystem {
    /// iOS says the name only for a network this app added, or with precise location already allowed, and asks nothing
    /// either way. Without the Access Wi-Fi Information entitlement it says nothing at all.
    func currentNetwork(_ completion: @escaping (CurrentGuestNetwork?) -> Void) {
        NEHotspotNetwork.fetchCurrent { network in
            let current = network.map { CurrentGuestNetwork(ssid: $0.ssid, accessPoint: $0.bssid) }
            DispatchQueue.main.async { completion(current) }
        }
    }

    func keep(ssid: String, passphrase: String?, completion: @escaping (GuestConfigurationAnswer) -> Void) {
        let configuration: NEHotspotConfiguration
        if let passphrase = passphrase, !passphrase.isEmpty {
            configuration = NEHotspotConfiguration(ssid: ssid, passphrase: passphrase, isWEP: false)
        } else {
            configuration = NEHotspotConfiguration(ssid: ssid)
        }
        // Stays after the app closes, until the climber forgets it or deletes the app.
        configuration.joinOnce = false
        NEHotspotConfigurationManager.shared.apply(configuration) { error in
            let answer = Self.answer(to: error)
            DispatchQueue.main.async { completion(answer) }
        }
    }

    func after(_ seconds: TimeInterval, _ work: @escaping () -> Void) {
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
    }

    func now() -> Date { Date() }

    private static func answer(to error: Error?) -> GuestConfigurationAnswer {
        guard let error = error as NSError? else { return .kept }
        guard error.domain == NEHotspotConfigurationErrorDomain,
              let code = NEHotspotConfigurationError(rawValue: error.code) else { return .failed }
        switch code {
        case .alreadyAssociated: return .alreadyOnIt
        case .userDenied: return .declined
        case .invalid, .invalidSSID, .invalidWPAPassphrase: return .invalid
        default: return .failed
        }
    }
}

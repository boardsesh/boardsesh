import Foundation

// Compile this harness with the production GuestNetworkJoin.swift. Time and iOS's answers are by hand, and nothing
// runs until a test says so.
private final class FakePhone: GuestNetworkSystem {
    var network: String?
    /// iOS never answers, until a test lets it.
    var isSilent = false
    private(set) var unanswered: [(CurrentGuestNetwork?) -> Void] = []
    private(set) var kept: [(ssid: String, passphrase: String?)] = []
    private var answers: [(GuestConfigurationAnswer) -> Void] = []
    private var waiting: [(at: Date, work: () -> Void)] = []
    private var clock = Date(timeIntervalSince1970: 0)

    private var current: CurrentGuestNetwork? { network.map { CurrentGuestNetwork(ssid: $0, accessPoint: "ap of \($0)") } }

    func currentNetwork(_ completion: @escaping (CurrentGuestNetwork?) -> Void) {
        if isSilent { unanswered.append(completion) } else { completion(current) }
    }
    func answerReads() {
        let late = unanswered
        unanswered = []
        late.forEach { $0(current) }
    }
    func keep(ssid: String, passphrase: String?, completion: @escaping (GuestConfigurationAnswer) -> Void) {
        kept.append((ssid, passphrase))
        answers.append(completion)
    }
    func after(_ seconds: TimeInterval, _ work: @escaping () -> Void) {
        waiting.append((clock.addingTimeInterval(seconds), work))
    }
    func now() -> Date { clock }

    func answer(_ answer: GuestConfigurationAnswer) { answers.removeFirst()(answer) }
    func pass(_ seconds: TimeInterval) {
        let end = clock.addingTimeInterval(seconds)
        while let next = waiting.enumerated().filter({ $0.element.at <= end }).min(by: { $0.element.at < $1.element.at }) {
            waiting.remove(at: next.offset)
            clock = next.element.at
            next.element.work()
        }
        clock = end
    }
    var isIdle: Bool { waiting.isEmpty }
}

@main
private enum GuestNetworkJoinTests {
    /// Holds on to the join too: nothing else does, and one let go answers nobody.
    private final class Results {
        var outcomes: [GuestJoinOutcome] = []
        var accessPoint: String?
        var join: GuestNetworkJoin?
    }

    private static func start(_ phone: FakePhone, passphrase: String? = "climbhard") -> (GuestNetworkJoin, Results) {
        let results = Results()
        let join = GuestNetworkJoin(system: phone)
        results.join = join
        join.join(ssid: "Gym Guest", passphrase: passphrase, confirmWithin: 15) {
            results.outcomes.append($0)
            results.accessPoint = $1
        }
        return (join, results)
    }

    static func joinsOnlyOncePhoneIsOnTheNetwork() {
        let phone = FakePhone()
        let (_, results) = start(phone)
        phone.answer(.kept)
        phone.pass(3)
        precondition(results.outcomes.isEmpty, "iOS saying yes is not being on the network")
        phone.network = "Gym Guest"
        phone.pass(1)
        precondition(results.outcomes == [.joined] && results.accessPoint == "ap of Gym Guest")
        precondition(phone.isIdle)
        precondition(phone.kept.count == 1 && phone.kept[0].ssid == "Gym Guest" && phone.kept[0].passphrase == "climbhard")
    }

    static func givesUpAfterTheWait() {
        let phone = FakePhone()
        phone.network = "Cafe"
        let (_, results) = start(phone)
        phone.answer(.kept)
        phone.pass(14)
        precondition(results.outcomes.isEmpty)
        phone.pass(2)
        precondition(results.outcomes == [.notConfirmed])
        phone.network = "Gym Guest"
        phone.pass(60)
        precondition(results.outcomes == [.notConfirmed] && phone.isIdle)
    }

    static func asksNothingWhenAlreadyThere() {
        let phone = FakePhone()
        phone.network = "Gym Guest"
        let (_, results) = start(phone, passphrase: nil)
        precondition(results.outcomes == [.alreadyJoined] && phone.kept.isEmpty)
        precondition(results.accessPoint == "ap of Gym Guest")
    }

    static func passesOnWhatIosSays() {
        let expected: [(GuestConfigurationAnswer, GuestJoinOutcome)] = [
            (.alreadyOnIt, .alreadyJoined), (.declined, .declined), (.invalid, .invalid), (.failed, .failed),
        ]
        for (answer, outcome) in expected {
            let phone = FakePhone()
            let (_, results) = start(phone)
            phone.answer(answer)
            precondition(results.outcomes == [outcome] && results.accessPoint == nil && phone.isIdle)
        }
    }

    static func aNewerJoinEndsTheOlder() {
        let phone = FakePhone()
        let (join, results) = start(phone)
        phone.answer(.kept)
        var second: [GuestJoinOutcome] = []
        join.join(ssid: "Other Gym", passphrase: nil, confirmWithin: 15) { outcome, _ in second.append(outcome) }
        precondition(results.outcomes == [.failed])
        phone.answer(.kept)
        phone.network = "Gym Guest"
        phone.pass(1)
        precondition(results.outcomes == [.failed] && second.isEmpty)
        phone.network = "Other Gym"
        phone.pass(1)
        precondition(second == [.joined])
    }

    static func aLateAnswerAfterCancelDoesNothing() {
        let phone = FakePhone()
        let (join, results) = start(phone)
        join.cancel()
        phone.answer(.kept)
        phone.network = "Gym Guest"
        phone.pass(20)
        join.cancel()
        precondition(results.outcomes == [.failed])
    }

    static func silenceBeforeTheQuestionIsNoName() {
        let phone = FakePhone()
        phone.isSilent = true
        let (_, results) = start(phone)
        phone.pass(2.9)
        precondition(phone.kept.isEmpty)
        phone.pass(0.2)
        precondition(phone.kept.count == 1, "asks all the same")
        // The answer that came too late is for nobody.
        phone.network = "Gym Guest"
        phone.answerReads()
        precondition(results.outcomes.isEmpty && phone.kept.count == 1)
        phone.isSilent = false
        phone.answer(.kept)
        precondition(results.outcomes == [.joined])
    }

    static func silenceAfterTheJoinStillEnds() {
        let phone = FakePhone()
        let (_, results) = start(phone)
        phone.isSilent = true
        phone.answer(.kept)
        phone.pass(14)
        precondition(results.outcomes.isEmpty)
        phone.pass(5)
        precondition(results.outcomes == [.notConfirmed])
        phone.network = "Gym Guest"
        phone.answerReads()
        phone.pass(60)
        precondition(results.outcomes == [.notConfirmed] && phone.isIdle)
    }

    static func main() {
        joinsOnlyOncePhoneIsOnTheNetwork()
        givesUpAfterTheWait()
        asksNothingWhenAlreadyThere()
        passesOnWhatIosSays()
        aNewerJoinEndsTheOlder()
        aLateAnswerAfterCancelDoesNothing()
        silenceBeforeTheQuestionIsNoName()
        silenceAfterTheJoinStillEnds()
        print("PASS guest Wi-Fi join: confirmation, wait, outcomes and replaced joins")
    }
}

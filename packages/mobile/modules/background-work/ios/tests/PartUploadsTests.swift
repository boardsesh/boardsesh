import Foundation

// Runs on a Mac without a simulator: the ledger, the files and the uploads with a system and a server of its own.
// See "Test the native uploader" in .github/workflows/ios-rn-ci.yml.

private let landed = PartAnswer.status(200, tag: "\"tag\"")

@main
struct PartUploadsTests {
    static func main() {
        sendsEveryPartAtOnce()
        goesOnAfterTheAppWasClosed()
        swipedAway()
        neverStartedAgainIsFound()
        theServerDecides()
        anotherChoiceOfNetwork()
        triesAgain()
        turnedDown()
        linksRunOut()
        filesGoMissing()
        noRoom()
        cutsOnlyAFewAhead()
        waitingForWifiLeavesRoom()
        ledgerCanNotBeSaved()
        lockedAfterARestart()
        signedOutWhileLocked()
        saysWhatItWaitsFor()
        theSystemTellsFirst()
        accountsStayApart()
        cancelLeavesNothing()
        ledgerOnDisk()
        answers()
        if failures > 0 {
            print("\(failures) failed")
            exit(1)
        }
        print("The native uploader: all passed")
    }

    static func sendsEveryPartAtOnce() {
        let phone = Phone()
        let video = phone.video(2500)
        phone.handOver(video, 2500, missing: [1, 2, 3])
        check(phone.system.numbers == [1, 2, 3], "all of them are the system's")
        check(phone.goesOnAlone(video.id) == true, "nothing is left for the app")
        let whole = try? Data(contentsOf: phone.files.documents.appendingPathComponent(video.file))
        let cut = [1, 2, 3].compactMap { phone.system.requests[phone.system.task($0) ?? 0] }
            .compactMap { try? Data(contentsOf: $0.file) }.reduce(Data(), +)
        check(cut == whole, "the parts are the video")
        phone.answer(video.id, 2, landed)
        check(phone.partFiles(video.id) == ["part-1", "part-3"], "a part that landed takes no more room")
        check(phone.ledger(video.id)?.parts[1].url == nil, "and its link is gone")
        check(phone.ledger(video.id)?.parts[1].tag == "\"tag\"", "its tag stays")
        phone.answer(video.id, 1, landed)
        phone.answer(video.id, 3, landed)
        check(phone.ledger(video.id)?.isDone == true, "done")
        check(phone.system.requests.isEmpty, "nothing is sent twice")
    }

    static func goesOnAfterTheAppWasClosed() {
        let phone = Phone()
        let video = phone.video(3000)
        phone.handOver(video, 3000, missing: [1, 2, 3])
        phone.answer(video.id, 1, landed)
        // The system closed the app, sent the rest, and tells the next run of the app.
        phone.open()
        phone.answer(video.id, 2, landed)
        phone.answer(video.id, 3, landed)
        check(phone.ledger(video.id)?.isDone == true, "it is done before JavaScript asked anything")
        phone.reconcile()
        check(phone.system.requests.isEmpty, "and nothing goes out again")
    }

    static func swipedAway() {
        let phone = Phone()
        let video = phone.video(3000)
        phone.handOver(video, 3000, missing: [1, 2, 3])
        phone.answer(video.id, 1, landed)
        // iOS cancels all of it, and says so at the next start.
        phone.open()
        phone.answer(video.id, 2, .stopped)
        phone.answer(video.id, 3, .stopped)
        check(phone.system.numbers == [2, 3], "only what is missing goes out again")
        check(phone.ledger(video.id)?.failedTries == 0, "it was not the connection")
    }

    static func neverStartedAgainIsFound() {
        let phone = Phone()
        let video = phone.video(3000)
        phone.handOver(video, 3000, missing: [1, 2, 3])
        let stray = phone.system.start(PartRequest(
            label: PartLabel(postId: UUID().uuidString, number: 1), file: phone.home, url: phone.home, network: .any,
            startsAt: nil
        ))
        phone.system.requests[phone.system.task(2)!] = nil
        phone.open()
        phone.queue.sync { phone.app.wake() }
        phone.settle()
        check(phone.system.numbers == [1, 1, 3], "it first lets the system tell")
        phone.reconcile()
        check(phone.system.cancelled == [stray], "a request without a ledger is stopped")
        check(phone.system.numbers == [1, 2, 3], "a request the system lost goes out again")
    }

    static func theServerDecides() {
        let phone = Phone()
        let video = phone.video(4000)
        phone.handOver(video, 4000, missing: [1, 2, 3, 4])
        phone.answer(video.id, 1, landed)
        phone.answer(video.id, 2, landed)
        let third = phone.system.task(3)
        // Part 1 is lost. Part 2 landed after the server was asked. Part 4 is there, and its answer got lost.
        phone.handOver(video, 4000, missing: [1, 2, 3], lost: [1], links: "2")
        check(phone.system.numbers == [1, 3], "the lost one goes again, the others don't")
        check(phone.system.task(3) == third, "one on its way is left alone")
        check(phone.ledger(video.id)?.landed == [2, 4], "what the server has is done")
        phone.handOver(video, 4000, missing: [1, 2, 3], links: "3")
        check(phone.system.numbers == [1, 3], "handed over twice is handed over once")

        var ledger = phone.ledger(video.id)!
        let all = [1, 2, 3, 4].map { UploadHandover.Part(number: $0, url: "https://parts/\($0)", isLost: false) }
        var older = try! JSONSerialization.jsonObject(with: JSONEncoder().encode(ledger)) as! [String: Any]
        older["parts"] = (older["parts"] as! [[String: Any]]).filter { $0["number"] as! Int != 4 }
        ledger = try! JSONDecoder().decode(UploadLedger.self, from: JSONSerialization.data(withJSONObject: older))
        _ = ledger.take(UploadHandover(
            postId: video.id, owner: "alex", file: video.file, bytes: 4000, partSize: part, parts: all,
            network: .any, expiresAt: phone.now + minute, retryAfter: [1000]
        ))
        check(ledger.parts.map(\.number) == [1, 2, 3, 4], "one the ledger never had is added")
        check(ledger.parts[3].state == .waiting && ledger.parts[3].url != nil && !ledger.isDone, "and waits its turn")
    }

    static func anotherChoiceOfNetwork() {
        let phone = Phone()
        let video = phone.video(2000)
        phone.handOver(video, 2000, missing: [1, 2], network: .unmetered)
        check(phone.system.requests.values.allSatisfy { $0.network == .unmetered }, "Wi-Fi only")
        phone.handOver(video, 2000, missing: [1, 2], network: .any)
        check(phone.system.cancelled.count == 2, "a request keeps its network, so those stop")
        check(phone.system.numbers == [1, 2], "and go out again")
        check(phone.system.requests.values.allSatisfy { $0.network == .any }, "over anything")
    }

    static func triesAgain() {
        let phone = Phone()
        let video = phone.video(2000)
        phone.handOver(video, 2000, missing: [1, 2])
        phone.answer(video.id, 1, .status(503, tag: nil))
        phone.answer(video.id, 2, .broken("network-1005"))
        check(phone.ledger(video.id)?.failedTries == 1, "together they are one go")
        let later = Date(timeIntervalSince1970: (phone.now + 1000) / 1000)
        check(phone.system.requests.values.allSatisfy { $0.startsAt == later }, "the system waits, not the app")
        phone.now += 1000
        phone.answer(video.id, 1, .status(429, tag: nil))
        check(phone.ledger(video.id)?.failedTries == 2, "the next go")
        phone.now += 3000
        phone.answer(video.id, 1, .broken("network-1005"))
        check(phone.ledger(video.id)?.notBefore == phone.now + 3000, "the last pause repeats")
        check(phone.ledger(video.id)?.parts[0].lastTrouble == "network-1005", "and what it was is written down")
        phone.queue.sync { phone.app.climberIsBack() }
        phone.settle()
        check(phone.system.numbers == [1, 2], "with the climber back it goes at once")
        check(phone.system.requests[phone.system.task(1)!]?.startsAt == nil, "without a pause")
        phone.answer(video.id, 1, landed)
        check(phone.ledger(video.id)?.failedTries == 0, "a part that lands starts the count over")
    }

    static func turnedDown() {
        let phone = Phone()
        let video = phone.video(3000)
        phone.handOver(video, 3000, missing: [1, 2, 3])
        phone.answer(video.id, 1, landed)
        phone.answer(video.id, 2, .status(404, tag: nil))
        check(phone.ledger(video.id)?.trouble == .refused, "it stops")
        check(phone.system.requests.isEmpty, "the others too, and nothing is tried again")
        check(phone.ledger(video.id)?.parts.allSatisfy { $0.url == nil } == true, "the dead links are gone")
        phone.handOver(video, 3000, missing: [2, 3], links: "2")
        check(phone.system.numbers == [2, 3], "new links carry it on")
        check(phone.ledger(video.id)?.landed == [1], "with what landed")
    }

    static func linksRunOut() {
        let phone = Phone()
        let video = phone.video(2000)
        phone.handOver(video, 2000, missing: [1, 2], lasts: 10 * minute)
        phone.answer(video.id, 1, landed)
        phone.now += 11 * minute
        phone.open()
        phone.answer(video.id, 2, .stopped)
        check(phone.ledger(video.id)?.trouble == .expired, "an old link is not tried")
        check(phone.system.requests.isEmpty, "nothing goes out")
        check(phone.ledger(video.id)?.landed == [1], "what landed stays")
        phone.handOver(video, 2000, missing: [2], links: "2")
        check(phone.system.numbers == [2], "the next start sends the rest")
    }

    static func filesGoMissing() {
        let phone = Phone()
        let video = phone.video(2000)
        phone.handOver(video, 2000, missing: [1, 2])
        let ledger = phone.ledger(video.id)!
        try? FileManager.default.removeItem(at: phone.files.partFile(ledger, 1))
        phone.answer(video.id, 1, .broken("network-1100"))
        check(phone.partFiles(video.id) == ["part-1", "part-2"], "a part file that went is cut again")
        try? FileManager.default.removeItem(at: phone.files.partFile(ledger, 1))
        try? FileManager.default.removeItem(at: phone.files.documents.appendingPathComponent(video.file))
        phone.answer(video.id, 1, .broken("network-1100"))
        check(phone.ledger(video.id)?.trouble == .fileGone, "without the video there is nothing to cut")
    }

    static func noRoom() {
        let phone = Phone()
        let video = phone.video(3000)
        phone.free = PartUploads.leaveFree + 3000
        phone.handOver(video, 3000, missing: [1, 2, 3])
        check(phone.ledger(video.id)?.trouble == .phoneFull, "a phone without room for all of it says so")
        check(phone.system.requests.isEmpty && phone.partFiles(video.id).isEmpty, "before it cuts anything")
        phone.free += 1
        phone.handOver(video, 3000, missing: [1, 2, 3])
        check(phone.system.numbers == [1, 2, 3], "and goes on once there is room")

        let other = phone.video(1000)
        phone.free = 0
        phone.handOver(other, 1000, missing: [1])
        check(phone.ledger(other.id)?.trouble == nil, "one that can wait for room waits")
        check(phone.goesOnAlone(other.id) == true, "and gets it when the others are sent")
        phone.free = PartUploads.leaveFree + 1001
        phone.answer(video.id, 2, landed)
        check(phone.ledger(other.id)?.isSending == true, "a part that left made it")
    }

    static func cutsOnlyAFewAhead() {
        let phone = Phone()
        let videos = [phone.video(20_000), phone.video(20_000), phone.video(20_000)]
        var most = 0
        for video in videos {
            // Handed over one after the other.
            phone.now += 1
            phone.handOver(video, 20_000, missing: Array(1...20))
        }
        check(phone.system.requests.count == PartUploads.mostCut, "not more than a few for all of them together")
        check(videos.allSatisfy { phone.goesOnAlone($0.id) == true }, "the app is started again for the rest")
        var sent: [String] = []
        while let (task, request) = phone.system.requests.min(by: { $0.key < $1.key }) {
            most = max(most, videos.reduce(0) { $0 + phone.partFiles($1.id).count })
            sent.append(request.label.postId)
            phone.system.requests[task] = nil
            phone.queue.sync { phone.app.ended(request.label, task: task, answer: landed) }
            phone.settle()
        }
        check(most == PartUploads.mostCut, "that is all the room they take, and not \(most)")
        check(videos.allSatisfy { phone.ledger($0.id)?.isDone == true }, "and all of them get there")
        check(sent.count == 60 && sent == videos.flatMap { Array(repeating: $0.id, count: 20) }, "one after the other")
    }

    static func waitingForWifiLeavesRoom() {
        let phone = Phone()
        let large = phone.video(20_000)
        phone.handOver(large, 20_000, missing: Array(1...20), network: .unmetered)
        check(phone.system.requests.count == PartUploads.mostCutForWifi, "it leaves some")
        phone.now += 1
        let video = phone.video(3000)
        phone.handOver(video, 3000, missing: [1, 2, 3])
        check(phone.ledger(video.id)?.isSending == true, "for one that may go over mobile data")
        check(phone.goesOnAlone(video.id) == false, "but nothing starts the app for the rest of it")
        check(phone.goesOnAlone(large.id) == true, "unlike the one on Wi-Fi")
    }

    static func ledgerCanNotBeSaved() {
        let phone = Phone()
        let video = phone.video(3000)
        phone.handOver(video, 3000, missing: [1, 2, 3])
        phone.canWrite(video.id, false)
        phone.answer(video.id, 1, landed)
        check(phone.ledger(video.id)?.trouble == .phoneFull, "it stops")
        check(phone.system.requests.isEmpty, "with nothing on its way that nobody could write down")
        check(phone.saved(video.id)?.parts[0].url != nil, "the phone still has the old one")
        phone.canWrite(video.id, true)
        phone.queue.sync { phone.app.climberIsBack() }
        phone.settle()
        check(phone.saved(video.id) == phone.ledger(video.id), "the next thing that happens saves it")
        check(phone.saved(video.id)?.parts.allSatisfy { $0.url == nil } == true, "and no link is left")
        check(phone.saved(video.id)?.landed == [1], "what landed counts")

        let last = phone.video(1000)
        phone.handOver(last, 1000, missing: [1])
        phone.canWrite(last.id, false)
        phone.answer(last.id, 1, landed)
        check(phone.ledger(last.id)?.isDone == true && phone.ledger(last.id)?.trouble == nil, "one that is up is up")
        phone.canWrite(last.id, true)
        phone.queue.sync { phone.app.wake() }
        phone.settle()
        check(phone.saved(last.id)?.parts[0].url == nil, "and its link goes too")
    }

    static func lockedAfterARestart() {
        let phone = Phone()
        let video = phone.video(2000)
        let theirs = phone.video(1000)
        phone.handOver(video, 2000, missing: [1, 2])
        phone.handOver(theirs, 1000, missing: [1], owner: "kim")
        phone.lock(video.id, true)
        phone.lock(theirs.id, true)
        phone.open()
        phone.reconcile()
        check(phone.system.cancelled.isEmpty, "a request without a ledger that can be read is left alone")

        let again = UploadHandover(
            postId: video.id, owner: "alex", file: video.file, bytes: 2000, partSize: part,
            parts: [.init(number: 2, url: "https://parts/2", isLost: false)], network: .any,
            expiresAt: phone.now + minute, retryAfter: [1000]
        )
        var trouble: UploadFileTrouble?
        phone.queue.sync { do { try phone.app.handOver(again) } catch { trouble = error as? UploadFileTrouble } }
        check(trouble == .locked, "a handover is turned down")
        check(phone.partFiles(video.id) == ["part-1", "part-2"], "and takes nothing away")

        phone.queue.sync { phone.app.clear(keepOwner: "alex") }
        check(phone.partFiles(theirs.id) == ["part-1"], "nobody knows whose it is yet")
        phone.lock(video.id, false)
        phone.lock(theirs.id, false)
        // It landed, and nobody could write that down.
        phone.system.requests[phone.system.task(2)!] = nil
        check(phone.ledger(video.id)?.isSending == true, "unlocked, it is all still there")
        check(phone.ledger(theirs.id, owner: "kim") == nil, "the other account's is gone by then")
        phone.settle()
        check(phone.system.numbers == [1, 2], "and what ended meanwhile goes again")
    }

    static func signedOutWhileLocked() {
        let phone = Phone()
        let video = phone.video(2000)
        phone.handOver(video, 2000, missing: [1, 2])
        phone.lock(video.id, true)
        phone.open()
        phone.queue.sync { phone.app.clear(keepOwner: nil) }
        phone.settle()
        check(!FileManager.default.fileExists(atPath: phone.files.root.path), "nothing is left on the phone")
        check(phone.system.requests.isEmpty, "nor on its way")
    }

    static func saysWhatItWaitsFor() {
        let phone = Phone()
        let large = phone.video(20_000)
        phone.handOver(large, 20_000, missing: Array(1...20), network: .unmetered)
        check(phone.waitsFor(large.id) == nil, "on Wi-Fi it goes")
        phone.told = []
        phone.queue.sync { phone.app.isPathCostly = true }
        check(phone.waitsFor(large.id) == .wifi, "on a hotspot it stands still")
        check(phone.told == [large.id], "and JavaScript hears of it")
        phone.now += 1
        phone.free = PartUploads.leaveFree
        let video = phone.video(1000)
        phone.told = []
        phone.handOver(video, 1000, missing: [1])
        check(phone.ledger(video.id)?.trouble == nil, "no room, and no failure")
        check(phone.waitsFor(video.id) == .wifi, "the room comes back on Wi-Fi")
        check(phone.told.contains(video.id), "and it says so")
        phone.queue.sync { phone.app.isPathCostly = false }
        check(phone.waitsFor(video.id) == .room, "on Wi-Fi it only waits its turn")
        phone.free = 1 << 40
        phone.answer(large.id, 1, landed)
        check(phone.waitsFor(video.id) == nil, "until it has one")
        phone.answer(video.id, 1, landed)
        phone.queue.sync { phone.app.isPathCostly = true }
        check(phone.waitsFor(video.id) == nil, "and one that is up waits for nothing")
    }

    static func theSystemTellsFirst() {
        let phone = Phone()
        let video = phone.video(3000)
        phone.handOver(video, 3000, missing: [1, 2, 3])
        phone.open()
        // Sent with the app closed, and iOS has only said so about one.
        let tasks = phone.system.requests.mapValues(\.label)
        phone.system.requests = [:]
        phone.queue.sync {
            phone.app.isSystemTelling = true
            phone.app.wake()
        }
        Thread.sleep(forTimeInterval: PartUploads.relaunchGrace + 0.5)
        phone.settle()
        check(phone.system.requests.isEmpty, "nothing counts as lost however long it takes")
        for (task, label) in tasks where label.number != 3 {
            phone.queue.sync { phone.app.ended(label, task: task, answer: landed) }
        }
        var isDone = false
        phone.queue.sync { phone.app.systemToldAll { isDone = true } }
        phone.settle()
        check(isDone, "it hears that the app is done with it")
        check(phone.system.numbers == [3], "then what it never told about goes again")
    }

    static func accountsStayApart() {
        let phone = Phone()
        let video = phone.video(1000)
        phone.handOver(video, 1000, missing: [1])
        check(phone.ledger(video.id, owner: "kim") == nil, "nobody else hears of it")
        let theirs = phone.video(1000)
        phone.handOver(theirs, 1000, missing: [1], owner: "kim")
        phone.queue.sync { phone.app.clear(keepOwner: "kim") }
        check(phone.queue.sync { phone.app.postIds } == [theirs.id], "the account that left takes its own along")
        check(phone.system.requests.values.map(\.label.postId) == [theirs.id], "and what it had on its way")
        phone.queue.sync { phone.app.clear(keepOwner: nil) }
        check(phone.system.requests.isEmpty, "nobody signed in, nothing on its way")
        check(phone.files.load().ledgers.isEmpty, "and nothing on the phone")
    }

    static func cancelLeavesNothing() {
        let phone = Phone()
        let video = phone.video(2000)
        phone.handOver(video, 2000, missing: [1, 2])
        let task = phone.system.task(1)!
        phone.queue.sync { phone.app.cancel(video.id) }
        check(phone.system.requests.isEmpty, "the system stops")
        check(phone.partFiles(video.id).isEmpty && phone.files.load().ledgers.isEmpty, "the files are gone")
        phone.queue.sync { phone.app.ended(PartLabel(postId: video.id, number: 1), task: task, answer: .stopped) }
        phone.settle()
        check(phone.system.requests.isEmpty, "a late word brings nothing back")
    }

    static func ledgerOnDisk() {
        let phone = Phone()
        let video = phone.video(1000)
        phone.handOver(video, 1000, missing: [1])
        check(phone.files.load().ledgers == [phone.ledger(video.id)!], "what is saved is what is known")
        let folder = phone.files.root.appendingPathComponent(video.id)
        try? Data("{".utf8).write(to: folder.appendingPathComponent("ledger.json"))
        phone.open()
        check(phone.queue.sync { phone.app.postIds }.isEmpty, "a broken one is dropped")
        phone.reconcile()
        check(phone.partFiles(video.id).isEmpty, "with its parts")
        check((try? phone.files.relativePath(phone.home.appendingPathComponent("docs/a/b.mp4").absoluteString)) == "a/b.mp4",
              "a video is named from the documents folder")
        check((try? phone.files.relativePath("file:///etc/hosts")) == nil, "nothing outside it is sent")
        check((try? phone.files.relativePath(phone.home.appendingPathComponent("docs/../x").path)) == nil, "nor around it")
    }

    static func answers() {
        let link = URL(string: "https://parts/secret")!
        let response = HTTPURLResponse(url: link, statusCode: 200, httpVersion: nil, headerFields: ["ETag": "\"a\""])
        check(UploadSession.answer(response, nil) == .status(200, tag: "\"a\""), "a taken part")
        let lost = URLError(.networkConnectionLost, userInfo: [NSURLErrorFailingURLErrorKey: link])
        check(UploadSession.answer(nil, lost) == .broken("network-1005"), "a lost connection, without the link")
        check(UploadSession.answer(nil, URLError(.cancelled)) == .stopped, "a stop")
        for network in [UploadLedger.Network.any, .unmetered] {
            let put = UploadSession.put(PartRequest(
                label: PartLabel(postId: "a", number: 1), file: link, url: link, network: network, startsAt: nil
            ))
            let allowed = [put.allowsCellularAccess, put.allowsExpensiveNetworkAccess, put.allowsConstrainedNetworkAccess]
            check(allowed == Array(repeating: network == .any, count: 3), "Wi-Fi only is no hotspot and no Low Data Mode")
        }
        check(UploadLedger.isRefusal(400) && UploadLedger.isRefusal(404) && UploadLedger.isRefusal(403), "for good")
        check(![408, 425, 429, 500, 503, 302].contains(where: UploadLedger.isRefusal), "passing")
    }
}

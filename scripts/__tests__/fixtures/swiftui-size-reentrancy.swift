import Foundation
import SwiftUI

// Only the Fabric callback boundary is stubbed. The reporter methods, lifecycle
// closures and ReportedSize state below come verbatim from installed Expo UI.
enum ExpoSwiftUI {
  final class ShadowNodeProxy: @unchecked Sendable {
    var setViewSize: ((CGSize) -> Void)?
  }
}

// A test-only substitution at the lock constructor keeps the extracted methods
// unchanged. Only the race scenario arms this one-shot, main-thread unlock hook.
private final class ProbeStateLock: Foundation.NSLock, @unchecked Sendable {
  @MainActor static var afterNextMainUnlock: (() -> Void)?

  override func unlock() {
    super.unlock()
    if Thread.isMainThread {
      MainActor.assumeIsolated {
        let hook = Self.afterNextMainUnlock
        Self.afterNextMainUnlock = nil
        hook?()
      }
    }
  }
}
private typealias NSLock = ProbeStateLock

// INSERT_REPORTED_SIZE

private struct ProbeReporter {
  var size: CGSize
  let shadowNodeProxy: ExpoSwiftUI.ShadowNodeProxy
  let lastReported: ReportedSize
  // INSERT_ANIMATABLE_DATA
  // INSERT_REPORT_METHOD
  // INSERT_LIFECYCLE
}

private final class Publications {
  var sizes: [CGSize] = []
  var duringLayout = false
  var inline = false
  var allMainThread = true
  var depth = 0
  var maximumDepth = 0
  var onPublish: ((CGSize) -> Void)?

  func receive(_ size: CGSize) {
    depth += 1
    maximumDepth = max(maximumDepth, depth)
    inline = inline || duringLayout
    allMainThread = allMainThread && Thread.isMainThread
    sizes.append(size)
    onPublish?(size)
    depth -= 1
  }

  func proxy() -> ExpoSwiftUI.ShadowNodeProxy {
    let proxy = ExpoSwiftUI.ShadowNodeProxy()
    proxy.setViewSize = { [weak self] in self?.receive($0) }
    return proxy
  }
}

private let first = CGSize(width: 30, height: 40)
private let second = CGSize(width: 50, height: 60)
private let third = CGSize(width: 70, height: 80)

private func require(_ condition: @autoclosure () -> Bool, _ message: String) {
  if !condition() {
    fputs("FAIL: \(message)\n", stderr)
    exit(1)
  }
}

// Pump queued main work with finite bounds. The race hook below has a separate
// bounded background-only barrier that never depends on main-queue execution.
private func drain(until predicate: () -> Bool = { false }, timeout: TimeInterval = 0.04) {
  let deadline = Date().addingTimeInterval(timeout)
  repeat {
    _ = RunLoop.main.run(mode: .default, before: Date().addingTimeInterval(0.002))
  } while !predicate() && Date() < deadline
}

private func expectDelivery(_ publications: Publications, _ expected: [CGSize]) {
  drain(until: { publications.sizes == expected }, timeout: 1)
  drain()
  require(publications.sizes == expected, "expected \(expected), received \(publications.sizes)")
  require(publications.allMainThread, "Fabric callback ran off the main thread")
  require(!publications.inline, "published inline during SwiftUI layout")
}

@MainActor private func run(_ scenario: String) {
  let publications = Publications()
  let proxy = publications.proxy()
  let state = ReportedSize()
  var reporter = ProbeReporter(size: first, shadowNodeProxy: proxy, lastReported: state)

  switch scenario {
  case "animation-inline":
    reporter.appeared()
    expectDelivery(publications, [first])
    publications.duringLayout = true
    reporter.animatableData = second.animatableData
    publications.duringLayout = false
    require(publications.sizes == [first], "animatableData setter published inline during layout")
    expectDelivery(publications, [first, second])

  case "lifecycle-wiring":
    reporter.appeared()
    expectDelivery(publications, [first])
    reporter.changed(second)
    require(publications.sizes == [first], "onChange published synchronously")
    expectDelivery(publications, [first, second])
    reporter.changed(third)
    reporter.disappeared()
    drain()
    require(publications.sizes == [first, second], "onDisappear did not cancel pending publication")

  case "latest-size":
    reporter.appeared()
    reporter.changed(second)
    reporter.animatableData = third.animatableData
    require(publications.sizes.isEmpty, "size burst published synchronously")
    expectDelivery(publications, [third])

  case "duplicate-size":
    reporter.appeared()
    expectDelivery(publications, [first])
    reporter.changed(first)
    reporter.animatableData = first.animatableData
    reporter.changed(first)
    drain()
    require(publications.sizes == [first], "duplicate delivered size was published again")

  case "latest-backtrack":
    reporter.appeared()
    expectDelivery(publications, [first])
    reporter.changed(second)
    reporter.changed(first)
    drain()
    require(publications.sizes == [first], "B queued then A latest delivered stale B or duplicate A")

  case "drain-report-race":
    reporter.appeared()
    expectDelivery(publications, [first])
    reporter.changed(second)
    let immutableReporter = reporter
    var hookFired = false
    ProbeStateLock.afterNextMainUnlock = {
      hookFired = true
      let finished = DispatchSemaphore(value: 0)
      DispatchQueue.global().async {
        var backgroundReporter = immutableReporter
        backgroundReporter.animatableData = first.animatableData
        finished.signal()
      }
      // unlock() already released the real lock. The background setter only
      // queues main work and returns; it must finish before B's drain continues.
      require(finished.wait(timeout: .now() + 1) == .success, "background race report did not finish")
    }
    drain(until: { publications.sizes.count >= 3 }, timeout: 1)
    ProbeStateLock.afterNextMainUnlock = nil
    drain()
    require(hookFired, "drain unlock hook did not execute")
    require(publications.sizes == [first, second, first], "lost latest A while B drained: \(publications.sizes)")
    require(publications.allMainThread, "drain race published off-main")
    require(publications.maximumDepth == 1, "drain race reentered its callback")

  case "proxy-replacement":
    reporter.appeared()
    expectDelivery(publications, [first])
    reporter.changed(second)
    let replacement = Publications()
    let replacementProxy = replacement.proxy()
    let replacementReporter = ProbeReporter(size: first, shadowNodeProxy: replacementProxy, lastReported: state)
    replacementReporter.changed(first)
    expectDelivery(replacement, [first])
    require(publications.sizes == [first], "pending size reached the replaced proxy")

  case "missing-callback":
    proxy.setViewSize = nil
    reporter.appeared()
    drain()
    proxy.setViewSize = { publications.receive($0) }
    reporter.changed(first)
    expectDelivery(publications, [first])

  case "disappear-cancel":
    reporter.appeared()
    reporter.changed(second)
    reporter.disappeared()
    reporter.changed(third)
    reporter.animatableData = third.animatableData
    drain()
    require(publications.sizes.isEmpty, "publication survived disappearance or restarted from stale setter")

  case "remount-generation":
    reporter.appeared()
    reporter.disappeared()
    let remounted = ProbeReporter(size: second, shadowNodeProxy: proxy, lastReported: state)
    remounted.appeared()
    expectDelivery(publications, [second])

  case "delivered-remount":
    reporter.appeared()
    expectDelivery(publications, [first])
    reporter.disappeared()
    reporter.appeared()
    expectDelivery(publications, [first, first])

  case "independent-reporters":
    reporter.appeared()
    let other = Publications()
    let otherProxy = other.proxy()
    let independent = ProbeReporter(size: second, shadowNodeProxy: otherProxy, lastReported: ReportedSize())
    independent.appeared()
    reporter.disappeared()
    expectDelivery(other, [second])
    require(publications.sizes.isEmpty, "cancelled reporter delivered while independent reporter drained")

  case "stopped-reporter-late-frame":
    reporter.appeared()
    expectDelivery(publications, [first])
    reporter.disappeared()
    let replacement = ProbeReporter(size: second, shadowNodeProxy: proxy, lastReported: ReportedSize())
    replacement.appeared()
    reporter.animatableData = third.animatableData
    reporter.changed(third)
    expectDelivery(publications, [first, second])

  case "deallocation":
    weak var releasedState: ReportedSize?
    weak var releasedProxy: ExpoSwiftUI.ShadowNodeProxy?
    do {
      let disposableState = ReportedSize()
      let disposableProxy = publications.proxy()
      releasedState = disposableState
      releasedProxy = disposableProxy
      let disposable = ProbeReporter(size: first, shadowNodeProxy: disposableProxy, lastReported: disposableState)
      disposable.appeared()
    }
    require(releasedState == nil, "queued block retained the size reporter")
    require(releasedProxy == nil, "queued block retained a replaced/deallocated Fabric proxy")
    drain()
    require(publications.sizes.isEmpty, "deallocated reporter delivered a callback")

  case "reentrant-callback":
    publications.onPublish = { size in
      if size == first {
        reporter.animatableData = second.animatableData
      }
    }
    reporter.appeared()
    expectDelivery(publications, [first, second])
    require(publications.maximumDepth == 1, "Fabric callback recursively reentered publication")

  case "same-size-reentry":
    publications.onPublish = { size in
      reporter.animatableData = size.animatableData
    }
    reporter.appeared()
    expectDelivery(publications, [first])
    require(publications.maximumDepth == 1, "same-size callback recursively reentered publication")

  case "off-main-stress":
    reporter.appeared()
    expectDelivery(publications, [first])
    let immutableReporter = reporter
    let group = DispatchGroup()
    let queue = DispatchQueue(label: "boardsesh.swiftui-size-probe", attributes: .concurrent)
    for worker in 0..<8 {
      group.enter()
      queue.async {
        var backgroundReporter = immutableReporter
        for sequence in 0..<64 {
          backgroundReporter.animatableData = CGSize(width: 100 + worker, height: 100 + sequence).animatableData
        }
        group.leave()
      }
    }
    drain(until: { group.wait(timeout: .now()) == .success }, timeout: 3)
    require(group.wait(timeout: .now()) == .success, "bounded off-main reports did not complete")
    reporter.changed(third)
    drain(until: { publications.sizes.last == third }, timeout: 1)
    drain()
    require(publications.sizes.last == third, "off-main burst overwrote the final main-thread size")
    require(publications.allMainThread, "off-main report invoked Fabric off the main thread")
    require(publications.maximumDepth == 1, "off-main stress recursively published")

  default:
    fputs("Unknown scenario: \(scenario)\n", stderr)
    exit(2)
  }
  print("PASS \(scenario)")
}

MainActor.assumeIsolated {
  require(Thread.isMainThread, "probe must start on the main thread")
  require(CommandLine.arguments.count == 2, "one scenario argument is required")
  run(CommandLine.arguments[1])
}

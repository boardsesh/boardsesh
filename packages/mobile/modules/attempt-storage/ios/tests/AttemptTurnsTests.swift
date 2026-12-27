import Foundation

enum AttemptTurnsTests {
  private static func frame(_ slot: Int, crowded: Bool = false, singleHand: Bool = false) -> PoseFrame {
    let hand = [0.5, 0.4, 0.9]
    let reach = slot % 36 < 12
    return PoseFrame(
      t: Double(slot) / 4, people: crowded ? 2 : reach ? 1 : 0,
      left: nil, right: singleHand ? nil : hand, torso: [0.5, 0.6, 0.9],
      leftWrist: hand)
  }

  static func run() throws {
    func scan(
      moving: Int? = nil, crowded: Int? = nil, oneHand: Bool = false,
      omitPhase: Bool = false
    ) throws -> [String: Double] {
      var turns = AttemptTurns()
      for slot in 0..<84 {
        let pose = frame(slot, crowded: slot == crowded, singleHand: oneHand || (omitPhase && slot % 2 == 0))
        try turns.add(pose, moving: moving == slot)
      }
      return try turns.finish(duration: 21)
    }
    let marks = try scan()
    precondition(marks == [
      "durationMs": 21000, "count": 2,
      "before0": 2750, "split0": 5875, "after0": 9000,
      "before1": 11750, "split1": 14875, "after1": 18000,
    ])
    let disturbed = try scan(moving: 23)
    precondition(disturbed["count"] == 1 && disturbed["split0"] == 14875)
    let bystander = try scan(crowded: 24)
    precondition(bystander == disturbed)
    let single = try scan(oneHand: true)
    let oneClock = try scan(omitPhase: true)
    precondition(single["count"] == 0 && oneClock == single)

    var broken = AttemptTurns()
    try broken.add(frame(0), moving: false)
    do {
      try broken.add(frame(2), moving: false)
      fatalError("Missing samples are not rests")
    } catch PoseError.unreadableVideo {}
    do {
      _ = try broken.finish(duration: 0.5)
      fatalError("A missing last quarter second invalidates the scan")
    } catch PoseError.unreadableVideo {}
  }
}

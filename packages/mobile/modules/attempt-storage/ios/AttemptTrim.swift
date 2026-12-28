import Foundation

/// Suggest a single climb or remove only idle setup. Never change the result or movie.
nonisolated enum AttemptTrim {
  // Search for an earlier drop at 2 Hz. Only a dense read can shorten the ending.
  struct Detail {
    let frames: [PoseFrame]
    let release: Double
    var score: Double? = nil
  }
  typealias ReadDetail = (_ start: Double, _ stop: Double) throws -> Detail?

  static func suggest(
    _ result: [String: Double], ending: [PoseFrame], duration: Double,
    detail: ReadDetail? = nil, firstMotion: () -> Double? = { nil },
    earlier: () throws -> [PoseFrame]?
  ) throws -> [String: Double] {
    let split = max(0, duration - 19)
    // Match the ranker's completeness check before searching outside its window.
    guard duration.isFinite, duration >= 4, result["unavailable"] == nil,
      let first = ending.first, let last = ending.last, first.t >= split,
      first.t - split < 0.25, duration - last.t < 0.25 else { return result }
    try Task.checkCancellation()

    let release = result["anchorMs"].map { $0 / 1000 }
    let landing = release.map {
      landingTime(ending, release: $0, initialHip: 0) != nil
    } == true
    // Keep an existing high-priority finish. A weak ending can be camera
    // pickup after a long walk-off, far from the actual climb.
    let rankedLanding = result["rank"] != nil && landing
    let search = split > 0 && detail != nil && (result["rank"] ?? 0) < 0.5
    guard rankedLanding || search else { return result }

    do {
      guard let lead = split > 0 ? try earlier() : [] else { return result }
      try Task.checkCancellation()
      guard let samples = observations(lead: lead, ending: ending, duration: duration),
        let effort = try singleEffort(samples, before: split + 2.5) else { return result }
      if landing, let release, !effort.agrees(with: release) { return result }
      let opening = openingStart(lead, motion: firstMotion())
      if rankedLanding, let release,
        let cut = bounds(lead: lead, ending: ending, samples: samples, release: release,
                         observedUntil: duration, duration: duration, opening: opening,
                         allowUpright: (result["rank"] ?? 0) >= 0.8,
                         allowSeated: effort.earlierDrop == nil && opening == nil)
      {
        return proposal(result, cut: cut)
      }
      guard search, let detail else { return result }
      guard let candidate = effort.earlierDrop else {
        guard let opening else { return result }
        var hint = result
        hint["setupStartMs"] = (opening * 1000).rounded(.down)
        hint["setupDurationMs"] = (duration * 1000).rounded()
        return hint
      }
      // Leave four seconds for the landing. A half-second boundary lets us
      // reuse the sparse prefix and read at most one extra 19-second window.
      let stop = floor(candidate * 2) / 2 + 4.5
      let start = max(0, stop - 19)
      try Task.checkCancellation()
      guard let dense = try detail(start, stop) else { return result }
      try Task.checkCancellation()
      let release = dense.release
      guard release.isFinite, abs(release - candidate) <= 1, effort.agrees(with: release),
        release < split + 2.5,
        firstReach(in: samples.compactMap(Reach.init).filter { $0.time > release + 2 }) == nil
      else { return result }
      let prefix = Array(lead.prefix { $0.t < start })
      guard let refined = observations(lead: prefix, ending: dense.frames, duration: stop) else { return result }
      // Only flag a validated earlier cut. Never carry over the ending's
      // rank or anchor, which may describe someone picking up the camera.
      var hint = ["trimReleaseMs": (release * 1000).rounded()]
      let strong = (0.8...1).contains(dense.score ?? 0)
      if let cut = bounds(lead: prefix, ending: dense.frames, samples: refined, release: release,
                          observedUntil: stop, duration: duration, opening: opening) {
        if strong { hint["earlierSupport"] = 1 }
        return proposal(hint, cut: cut)
      }
      guard strong, result.isEmpty, !separateVisit(prefix + dense.frames, before: release),
        let end = emptyAfterLanding(dense.frames, release: release, lead: lead, ending: ending)
      else { return result }
      return proposal(hint, cut: 0...end)
    } catch is CancellationError {
      throw CancellationError()
    } catch {
      // An optional seek must not invalidate a completed ending review.
      try Task.checkCancellation()
      return result
    }
  }

  // Only shorten a still opening when the first movement coincides with someone arriving.
  // Require two distinct torso observations. Never restart after a false start.
  private static func openingStart(_ lead: [PoseFrame], motion: Double?) -> Double? {
    guard let motion, motion >= 3,
      let arrival = lead.firstIndex(where: { $0.people != 0 }),
      (0...2).contains(lead[arrival].t - motion) else { return nil }
    let visible = lead[arrival...].prefix { $0.t - lead[arrival].t <= 1.6 }
      .filter { $0.people == 1 && height($0.torso) != nil }
    guard let first = visible.first, let last = visible.last, last.t - first.t >= 0.25
    else { return nil }
    return motion - 2
  }

  private static func proposal(_ hint: [String: Double], cut: ClosedRange<Double>) -> [String: Double] {
    var result = hint
    result["trimStartMs"] = (cut.lowerBound * 1000).rounded(.down)
    result["trimEndMs"] = (cut.upperBound * 1000).rounded(.down)
    return result
  }

  // A sparse drop selects where to look, never which clip to keep. A hand
  // may already have left the wall by the last high hip sample. Require two
  // recent reaches, then two lower observations at distinct times.
  private struct Effort {
    let earlierDrop: Double?
    let observations: [Double]

    // The final descent might be too close to the end to have two lower
    // sparse samples. Compare even a lone earlier fall to the dense release.
    func agrees(with release: Double) -> Bool {
      observations.allSatisfy { abs($0 - release) <= 2.5 }
    }
  }

  private static func singleEffort(_ samples: [PoseFrame], before limit: Double) throws -> Effort? {
    var candidate: Double?
    var largest = 0.0
    var drops: [Double] = []
    for index in samples.indices {
      if index.isMultiple(of: 64) { try Task.checkCancellation() }
      let frame = samples[index]
      guard frame.people == 1, let hip = height(frame.torso) else { continue }
      let recent = samples[...index].reversed().prefix { frame.t - $0.t <= 1.6 }
        .compactMap(Reach.init)
      guard let last = recent.first, frame.t - last.time <= 0.8,
        recent.contains(where: { last.time - $0.time >= 0.25 }) else { continue }
      var lower: [(time: Double, hip: Double)] = []
      for next in samples[(index + 1)...] {
        let elapsed = next.t - frame.t
        if elapsed > 1.6 { break }
        guard elapsed >= 0.3, next.people == 1, let root = height(next.torso) else { continue }
        if let previous = lower.last, next.t - previous.time < 0.25 {
          // Two views at the sparse/dense join are only one observation.
          lower[lower.count - 1].hip = min(previous.hip, root)
        } else {
          lower.append((next.t, root))
        }
      }
      guard let low = zip(lower, lower.dropFirst()).map({ min($0.hip, $1.hip) }).max() else { continue }
      let drop = low - hip
      // A second distinct effort can have just one visible hand. Never
      // promote the larger of two falls to a whole-recording edit.
      guard drop >= 0.09 else { continue }
      if let first = drops.first, frame.t - first > 2.5 { return nil }
      drops.append(frame.t)
      if frame.t < limit, drop >= largest {
        largest = drop
        candidate = frame.t
      }
    }
    return Effort(earlierDrop: candidate, observations: drops)
  }

  struct Reach {
    let time: Double
    let hip: Double
    let paired: Bool

    init?(_ frame: PoseFrame) {
      guard frame.people == 1, let root = height(frame.torso) else { return nil }
      let hands = handHeights(frame)
      guard hands.contains(where: { $0 <= root - 0.10 }) else { return nil }
      time = frame.t
      hip = root
      paired = hands.filter { $0 <= root - 0.055 }.count == 2
    }
  }

  // Vision coordinates increase towards the floor. Ignore unobserved joints.
  static func height(_ point: [Double]?) -> Double? {
    guard let point, point.count == 3, point.allSatisfy({ (0...1).contains($0) }),
      point[2] >= 0.2 else { return nil }
    return point[1]
  }

  static func leftHand(_ frame: PoseFrame) -> Double? {
    height(frame.left) ?? height(frame.leftWrist)
  }

  static func rightHand(_ frame: PoseFrame) -> Double? {
    height(frame.right) ?? height(frame.rightWrist)
  }

  static func handHeights(_ frame: PoseFrame) -> [Double] {
    [leftHand(frame), rightHand(frame)].compactMap { $0 }
  }

  // Bending over the phone or walking back into view can look like a much
  // larger drop than a fall low on the wall. Revisit unscored replays
  // after all cut decisions. A request for confirmation stays in place.
  static func checkReplay(
    _ proposal: [String: Double], ending: [PoseFrame], duration: Double, lead: [PoseFrame]? = nil
  ) -> [String: Double] {
    guard duration.isFinite, duration > 0 else { return proposal }
    if proposal.isEmpty, let release = handRelease(ending, lead: lead, duration: duration) {
      return ["anchorMs": (release * 1000).rounded()]
    }
    guard let anchor = proposal["anchorMs"], anchor.isFinite,
      proposal.count == 1 || (proposal.count == 2 && proposal["matchReview"] == 0),
      ending.allSatisfy({ $0.people <= 1 }) else { return proposal }
    let release = anchor / 1000
    let reaches = ending.compactMap(Reach.init)
    // A crouch into a sit start can win the drop search before either hand
    // goes up. Leave more than one sample between that drop and the first reach.
    guard let firstReachTime = reaches.first?.time else { return proposal }
    let setup = firstReachTime > release + 0.2
    // A first landing can straddle the start of the dense scan. Only move
    // forward with complete coverage and no reaching in the sparse prefix.
    if setup {
      let prefix = lead ?? []
      guard observations(lead: prefix, ending: ending, duration: duration) != nil,
        !prefix.contains(where: { Reach($0) != nil }) else { return proposal }
    }
    if !setup, release < duration, let fall = fallBeforeExit(ending, before: release) {
      let prefix = lead ?? []
      let frames = prefix + ending
      if observations(lead: prefix, ending: ending, duration: duration) != nil,
        let start = pullOn(frames.prefix { $0.t <= fall }.compactMap(Reach.init), release: fall),
        !separateVisit(frames, before: start.time),
        visibleThroughout(frames, from: start.time, until: fall) {
        var replay = proposal
        replay["anchorMs"] = (fall * 1000).rounded()
        return replay
      }
    }
    // Otherwise protect reaches around the apparent fall. Ignore only a
    // brief one-handed gesture afterwards, such as reaching for the phone.
    let recent = reaches.filter { $0.time >= release - 1.6 }
    if !setup, let first = recent.first, let last = recent.last {
      guard first.time > release + 0.8, last.time - first.time < 0.25,
        !recent.contains(where: \.paired) else { return proposal }
    }
    guard let highest = reaches.lazy.filter({ setup || $0.time < release - 1.6 }).map(\.hip).min() else {
      return proposal
    }

    // Require a sustained pull-on and rise, then a fast drop of both the
    // hips and a hand from near the high point. A resting climber can
    // still reach up to feel the holds with both feet on the mat.
    var firstDrop: Double?
    var drop: Double?
    for index in ending.indices.dropFirst() {
      let frame = ending[index]
      let previous = ending[index - 1]
      guard let reach = Reach(frame), frame.t - previous.t <= 0.2,
        let prior = Reach(previous), abs(prior.hip - reach.hip) <= 0.04,
        dropsFromWall(ending[index...], hip: reach.hip)
      else { continue }
      // One hand can rule out a unique fall even lower on the wall.
      // Only two consecutive paired reaches can select a replacement.
      if let firstDrop, frame.t - firstDrop > 1 { return proposal }
      if firstDrop == nil { firstDrop = frame.t }
      if drop == nil, prior.paired, reach.paired, reach.hip <= highest + 0.04 { drop = frame.t }
    }
    var replay = proposal
    // A low traverse may end by standing up. Only replace an apparent
    // setup after the prefix checks above and without a competing fall.
    if setup, firstDrop == nil, let time = handRelease(ending, lead: lead, duration: duration),
      visibleThroughout(ending, from: release, until: time) {
      replay["anchorMs"] = (time * 1000).rounded()
      return replay
    }
    guard let drop, let start = pullOn(reaches.filter { $0.time <= drop }, release: drop, replay: true),
      visibleThroughout(ending, from: setup ? release : start.time, until: drop) else { return proposal }
    if setup, firstReach(in: reaches.filter { $0.time > drop + 1.6 }) != nil { return proposal }
    replay["anchorMs"] = (drop * 1000).rounded()
    return replay
  }

  private static func handRelease(_ ending: [PoseFrame], lead: [PoseFrame]?, duration: Double) -> Double? {
    guard let history = observations(lead: lead ?? [], ending: ending, duration: duration) else { return nil }
    let samples = ending.map {
      HandRelease(time: $0.t, people: $0.people, hip: height($0.torso), left: leftHand($0), right: rightHand($0))
    }
    let reaches = history.compactMap { Reach($0)?.time }
    guard let candidate = HandRelease.find(in: samples, reaches: reaches, duration: duration),
      firstReach(in: ending.filter { $0.t > candidate.lowered }.compactMap(Reach.init)) == nil else { return nil }
    return candidate.release
  }

  private static func dropsFromWall(_ frames: ArraySlice<PoseFrame>, hip: Double) -> Bool {
    guard let start = frames.first else { return false }
    return dropped(leftHand, from: start, hip: hip, in: frames)
      || dropped(rightHand, from: start, hip: hip, in: frames)
  }

  // If a climber is already on the wall when the camera starts, the first
  // reliable hand estimate may be mid-climb. Only cut across observed setup.
  private static func leadIn(_ frames: [PoseFrame], before pull: Reach, climb: [Reach]) -> Double {
    // A walk-up with hands at the waist can precede a sit start. Check that
    // the hips are lower at pull-on AND on a later two-handed reach. A single
    // bad estimate or an empty room must not move the start.
    let pairedHip = climb.lazy.filter { reach in
      reach.paired && (0.25...1.6).contains(reach.time - pull.time)
    }.map(\.hip).max()
    var approach: [Double] = []
    var uncertainReach: Double?
    var allowApproach = true
    var lastSetup = 0.0
    for frame in frames where frame.t < pull.time && frame.people == 1 {
      let hands = handHeights(frame)
      guard let hip = height(frame.torso) else {
        // Losing the torso can hide an earlier move. Use the pull-on hip
        // only to veto the walk-up fallback, never to infer setup.
        if hands.contains(where: { $0 < pull.hip - 0.08 }) {
          if let uncertainReach {
            if frame.t - uncertainReach >= 0.25 { allowApproach = false }
          } else {
            uncertainReach = frame.t
          }
        }
        continue
      }
      if hands.contains(where: { $0 < hip - 0.08 }) { break }
      if hands.count == 2 && hands.allSatisfy({ $0 >= hip - 0.02 }) {
        lastSetup = frame.t
      }
      guard allowApproach, let pairedHip, pull.time - frame.t <= 2.5,
        min(pull.hip, pairedHip) - hip >= 0.055, !hands.isEmpty,
        hands.allSatisfy({ $0 > hip - 0.055 }) else { continue }
      // Confirm both hands together. Adjacent samples from the sparse and
      // dense passes may show the very same moment.
      if hands.count == 2 && approach.contains(where: { (0.25...0.75).contains(frame.t - $0) }) {
        lastSetup = frame.t
      }
      approach.append(frame.t)
    }
    return max(0, min(lastSetup, pull.time - 2))
  }

  private static func observations(
    lead: [PoseFrame], ending: [PoseFrame], duration: Double
  ) -> [PoseFrame]? {
    // Check every observation, including the gaps before the climb. Never infer a
    // cut through a missing chunk, a second person, or a change of time base.
    let split = max(0, duration - 19)
    var sparse: [PoseFrame] = []
    for (samples, start, stop, gap) in [(lead, 0.0, split, 0.75), (ending, split, duration, 0.25)] {
      guard stop == start || !samples.isEmpty else { return nil }
      var previous: Double?
      var lastBin = -1.0
      for frame in samples {
        guard (start..<stop).contains(frame.t), (0...1).contains(frame.people),
          frame.t - (previous ?? start) <= gap else { return nil }
        if let previous, frame.t <= previous { return nil }
        previous = frame.t
        // Match the lead cadence even for climbs which start inside the dense tail.
        let bin = floor((frame.t - start) * 2 + 1e-8)
        if bin > lastBin {
          sparse.append(frame)
          lastBin = bin
        }
      }
      guard stop - (previous ?? start) <= gap else { return nil }
    }
    return sparse
  }

  private static func bounds(
    lead: [PoseFrame], ending: [PoseFrame], samples: [PoseFrame],
    release: Double, observedUntil: Double, duration: Double, opening: Double?,
    allowUpright: Bool = false, allowSeated: Bool = false
  ) -> ClosedRange<Double>? {
    let reaches = samples.compactMap(Reach.init)
    let climb = reaches.filter { $0.time <= release + 0.001 }
    guard let (start, rose) = continuousPull(climb, release: release),
      let landing = landingTime(ending, release: release, initialHip: start.hip)
        ?? (rose && allowUpright ? uprightLanding(ending, release: release, initialHip: start.hip) : nil),
      firstReach(in: reaches.filter { $0.time > landing + 0.5 }) == nil
    else { return nil }

    // Do not link an exit and re-entry even if both people have similar poses.
    let frames = lead + ending
    guard !separateVisit(frames, before: start.time),
      visibleThroughout(frames, from: start.time, until: landing) else { return nil }

    let upper = min(observedUntil, max(release + 2, landing + 1.25))
    // Reaching before sitting can hide the rise from the first reach.
    // Keep the whole approach and never shorten an earlier search window.
    if !rose {
      guard allowSeated, upper >= 3, duration - upper >= 1,
        seatedLanding(ending, climb: climb, start: start, release: release, landing: landing)
      else { return nil }
      return 0...upper
    }

    // Leave room for a crouch before the first reach and a step away after landing.
    var lower = leadIn(frames, before: start, climb: climb)
    // A verified landing can still leave minutes of setup if wrists were
    // hidden on the walk-up. A closer read can also reveal an earlier body.
    if lower == 0, let opening, let first = frames.first(where: { $0.people != 0 }),
      opening <= first.t - 2 {
      lower = opening
    }
    // The close read can end minutes before the movie. Measure time saved
    // against the original while keeping both bounds inside observed footage.
    guard upper - lower >= 3, duration - (upper - lower) >= 1 else { return nil }
    return lower...upper
  }

  private static func visibleThroughout(_ frames: [PoseFrame], from start: Double, until end: Double) -> Bool {
    var visible = start
    for frame in frames where frame.t >= start && frame.t <= end {
      guard let time = frame.people == 1 ? frame.t : frame.confirmedReachTime, time <= end else { continue }
      guard time - visible <= 1.05 else { return false }
      visible = time
    }
    return true
  }

  // A short or low first try can fail the reach and descent tests. If someone
  // was clearly visible, left the frame and came back, don't combine those
  // visits. Require two distinct observations, followed by a full five-second
  // replay interval off camera. Empty footage before anyone appears is fine.
  static func separateVisit(_ frames: [PoseFrame], before pull: Double) -> Bool {
    var first = -Double.infinity
    var last = -Double.infinity
    var confirmed = false
    for frame in frames where frame.t <= pull && frame.people == 1 {
      if confirmed, frame.t - last >= 5 { return true }
      if frame.t - last > 1.05 { first = frame.t }
      // One isolated detection must not erase an established visit.
      if frame.t - first >= 0.25 { confirmed = true }
      last = frame.t
    }
    return false
  }

  // At least three reaches in 1.6 seconds, including one with both hands up.
  private static func firstReach(in reaches: [Reach]) -> Int? {
    reaches.indices.first { index in
      // At the join, the same reach can be sampled milliseconds apart.
      // Count it once and retain paired hands from either side of the join.
      var previous = -Double.infinity
      var count = 0
      var paired = false
      for reach in reaches[index...] {
        if reach.time - reaches[index].time > 1.6 { break }
        if reach.time - previous >= 0.25 {
          if count == 3 { break }
          previous = reach.time
          count += 1
        }
        paired = paired || reach.paired
      }
      return count == 3 && paired
    }
  }

  private static func pullOn(_ reaches: [Reach], release: Double, replay: Bool = false) -> Reach? {
    guard let (start, rose) = continuousPull(reaches, release: release, replay: replay), rose else { return nil }
    return start
  }

  private static func continuousPull(
    _ reaches: [Reach], release: Double, replay: Bool = false
  ) -> (start: Reach, rose: Bool)? {
    guard let last = reaches.last, release - last.time < 1.25,
      let index = firstReach(in: reaches) else { return nil }
    let start = reaches[index]
    guard release - start.time >= 2.5 else { return nil }

    // Use the earliest sustained reach. A long gap or an earlier fall may be
    // two separate attempts, so never jump to a later start to rescue the edit.
    var previous = start
    var highest = start.hip
    var lowest: Double?
    var rise = 0.0
    for reach in reaches[index...] {
      guard reach.time - previous.time <= 2.1, reach.hip <= highest + 0.16 else { return nil }
      // Require both the crouch and the subsequent rise in consecutive
      // observations. A single misplaced hip can mimic either movement.
      if replay, (0.05...0.2).contains(reach.time - previous.time) {
        if previous.paired && reach.paired {
          lowest = max(lowest ?? 0, min(previous.hip, reach.hip))
        }
        if let lowest { rise = max(rise, lowest - max(previous.hip, reach.hip)) }
      }
      highest = min(highest, reach.hip)
      previous = reach
    }
    // A long low traverse can start with a reach before the climber sits.
    // Count the rise from that crouch for replay only. Keep trim limits fixed.
    let lowClimb = replay && release - start.time >= 5 && rise >= 0.055
    return (start, lowClimb || start.hip - highest >= 0.10)
  }
}

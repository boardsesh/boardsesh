// The runner inserts the installed library's methods, without translating them.
// Android views/pointer transport are stubbed; the reentrant state transition is real Kotlin.
object UiThreadUtil {
  fun assertOnUiThread() {}
}

class Detector {
  fun recordHandlerIfNotPresent(handler: TestGestureHandler) {
    error("Unexpected detector registration: $handler")
  }
}

class Orchestrator {
  val finalStates = mutableListOf<Int>()

  fun onHandlerStateChange(handler: TestGestureHandler, newState: Int, oldState: Int) {
    check(oldState == TestGestureHandler.STATE_BEGAN)
    finalStates.add(newState)
    // Matches cleanupFinishedHandlers -> reset after a terminal transition.
    handler.orchestrator = null
  }
}

class TestGestureHandler {
  companion object {
    const val STATE_UNDETERMINED = 0
    const val STATE_FAILED = 1
    const val STATE_BEGAN = 2
    const val STATE_CANCELLED = 3
    const val STATE_ACTIVE = 4
    const val STATE_END = 5
    var nextEventCoalescingKey = 0
  }

  var state = STATE_BEGAN
  var trackedPointersCount = 1
  var eventCoalescingKey = 0
  var hostDetectorView: Detector? = null
  var orchestrator: Orchestrator? = Orchestrator()
  var isAwaiting = false
  var cancellationEvents = 0
  var stateChangeEvents = 0
  var onPointerCancellation: () -> Unit = {}

  private fun cancelPointers() {
    // Native cancelPointers clears pointers before its synchronous dispatchTouchEvent.
    trackedPointersCount = 0
    cancellationEvents += 1
    onPointerCancellation()
  }

  private fun onCancel() {}
  private fun onFail() {}
  private fun onStateChange(newState: Int, oldState: Int) {
    check(newState in listOf(STATE_CANCELLED, STATE_FAILED, STATE_END))
    check(oldState == STATE_BEGAN)
    stateChangeEvents += 1
  }

  // INSERT_INSTALLED_METHODS
}

fun main(arguments: Array<String>) {
  val scenario = arguments.single()
  val handler = TestGestureHandler()
  val orchestrator = handler.orchestrator!!
  val expectedState = when (scenario) {
    "reentrant-fail" -> {
      handler.onPointerCancellation = { handler.fail() }
      TestGestureHandler.STATE_FAILED
    }
    "reentrant-end" -> {
      handler.onPointerCancellation = { handler.end() }
      TestGestureHandler.STATE_END
    }
    "reentrant-cancel" -> {
      handler.onPointerCancellation = { handler.cancel() }
      TestGestureHandler.STATE_CANCELLED
    }
    "ordinary-cancel" -> TestGestureHandler.STATE_CANCELLED
    "no-pointers" -> {
      handler.trackedPointersCount = 0
      TestGestureHandler.STATE_CANCELLED
    }
    else -> error("Unknown scenario: $scenario")
  }

  handler.cancel()
  check(handler.state == expectedState) { "Nested terminal state was overwritten" }
  check(handler.stateChangeEvents == 1) { "Expected one state-change callback" }
  check(orchestrator.finalStates == listOf(expectedState)) { "Expected one final transition" }
  check(handler.cancellationEvents == if (scenario == "no-pointers") 0 else 1)
  check(handler.orchestrator == null) { "Finished handler retained its orchestrator" }
  println("PASS $scenario")
}

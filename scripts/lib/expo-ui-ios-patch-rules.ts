// Native Expo UI safeguards; the runtime sizing probe verifies the installed Swift behavior.
export const expoUiIosPatchRules = [
  // The iOS half wires the native post-animation dismiss signal through to the
  // `onFullyDismissed` prop. Drop it and the prop still TYPE-checks (the types
  // hunk lives in the same patch) but silently never fires — LogAscentSheet,
  // ClimbFilterSheet, AddToPlaylistSheet and AddBetaVideoSheet all rely on it.
  {
    package: '@expo/ui',
    file: 'src/community/bottom-sheet/BottomSheet.ios.tsx',
    sentinels: ['onFullyDismissedRef', 'onDismiss={fireCloseCallbacks}', 'coordinator must observe index -1'],
    orderedSentinels: ['onChangeRef.current?.(-1);', 'onFullyDismissedRef.current?.();'],
    patchedKey: '@expo/ui@58.2.0',
  },
  // SwiftUI RNHostView owners can overlap for the same hosted React view.
  // The shared native handler must survive until every owner releases its lease;
  // JS typechecks and bundles cannot detect a missing native touch recognizer.
  {
    package: '@expo/ui',
    file: 'ios/ExpoUITouchHandlerHelper.mm',
    sentinels: [
      'static char ExpoUITouchHandlerLeaseCountKey;',
      'if (leaseCount == nil) {\n        return nil;\n      }',
      '@(leaseCount.unsignedIntegerValue + 1), OBJC_ASSOCIATION_RETAIN_NONATOMIC);\n      return recognizer;',
      'objc_setAssociatedObject(touchHandler, &ExpoUITouchHandlerLeaseCountKey, @1, OBJC_ASSOCIATION_RETAIN_NONATOMIC);',
      'if (![touchHandler isKindOfClass:[RCTSurfaceTouchHandler class]] || touchHandler.view != view)',
      'if (leaseCount == nil) {\n    return;\n  }',
      'if (leaseCount.unsignedIntegerValue > 1)',
      '@(leaseCount.unsignedIntegerValue - 1), OBJC_ASSOCIATION_RETAIN_NONATOMIC);\n    return;',
      'objc_setAssociatedObject(touchHandler, &ExpoUITouchHandlerLeaseCountKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);',
    ],
    orderedSentinels: [
      'touchHandler.view != view',
      'if (leaseCount.unsignedIntegerValue > 1)',
      '[(RCTSurfaceTouchHandler *)touchHandler detachFromView:view];',
    ],
    patchedKey: '@expo/ui@58.2.0',
  },
  // Sizing inside animatableData can synchronously mount SwiftUI again through Fabric.
  // Keep delivery deferred, coalesced and scoped to a mounted reporter.
  {
    package: '@expo/ui',
    file: 'ios/RNHostView.swift',
    sentinels: [
      'private struct ReportAnimatedHostSize: SwiftUI.View',
      '.background(ReportAnimatedHostSize(shadowNodeProxy: props.shadowNodeProxy))',
      'private final class ReportedSize: @unchecked Sendable',
      'private let stateLock = NSLock()',
      'private var isActive = false',
      'private weak var pendingProxy: ExpoSwiftUI.ShadowNodeProxy?',
      'private weak var deliveredProxy: ExpoSwiftUI.ShadowNodeProxy?',
      'lastReported.beginReporting()',
      '.onDisappear { lastReported.endReporting() }',
      'private func report(_ size: CGSize) {\n    lastReported.report(size, to: shadowNodeProxy)\n  }',
      'DispatchQueue.main.async { [weak self] in',
      'self?.deliver(expectedGeneration)',
      'guard isActive, generation == expectedGeneration else',
      'publish(size)',
    ],
    orderedSentinels: [
      'private func deliver(_ expectedGeneration: UInt64)',
      'guard isActive, generation == expectedGeneration else',
      'pendingProxy = nil\n    deliveryScheduled = false\n    guard let size, let proxy, let publish = proxy.setViewSize else',
      'deliveredSize = size',
      'stateLock.unlock()\n    publish(size)',
    ],
    patchedKey: '@expo/ui@58.2.0',
  },
] as const;

export const reactNativePatchRules = [
  {
    package: 'react-native',
    file: 'ReactCommon/react/renderer/scheduler/Scheduler.h',
    sentinels: ['std::shared_ptr<std::atomic<bool>> delegateInvalidated_;'],
    patchedKey: 'react-native@0.88.2',
  },
  {
    package: 'react-native',
    file: 'ReactCommon/react/renderer/scheduler/Scheduler.cpp',
    sentinels: [
      'Scheduler::~Scheduler() {\n  // Boardsesh #5293:',
      '*delegateInvalidated_ = true;',
      'delegateInvalidated_ = std::make_shared<std::atomic<bool>>(false);',
      'invalidated = delegateInvalidated_',
      'if (*invalidated) {\n              return;',
      'if (*invalidated) {\n            return;',
    ],
    patchedKey: 'react-native@0.88.2',
  },
  {
    package: 'react-native',
    file: 'ReactCommon/react/utils/SimpleThreadSafeCache.h',
    sentinels: [
      '// Boardsesh #8426:',
      '// mutex. Concurrent misses may generate twice; the first insertion wins.',
      '// Copy while locked so a concurrent eviction cannot invalidate an iterator.',
      'auto generatedValue = generator();\n    std::lock_guard<std::mutex> lock(mutex_);\n    if (auto it = map_.find(key); it != map_.end())',
      'list_.emplace_front(key, std::move(generatedValue));',
    ],
    patchedKey: 'react-native@0.88.2',
  },
  // #8885: TurboModule lookup returns nil during a restart. Guard both reads
  // before dispatching, even when only one of them appears in crash reports.
  {
    package: 'react-native',
    file: 'Libraries/Blob/RCTFileReaderModule.mm',
    sentinels: [
      `  dispatch_queue_t queue = blobManager.methodQueue;
  if (queue == nil) {
    reject(RCTErrorUnspecified, @"BlobModule is unavailable for this file read", nil);
    return;
  }
  dispatch_async(queue, read);`,
      ...[
        `- (void)readAsText:(NSDictionary<NSString *, id> *)blob
          encoding:(NSString *)encoding
           resolve:(RCTPromiseResolveBlock)resolve
            reject:(RCTPromiseRejectBlock)reject`,
        `- (void)readAsDataURL:(NSDictionary<NSString *, id> *)blob
              resolve:(RCTPromiseResolveBlock)resolve
               reject:(RCTPromiseRejectBlock)reject`,
      ].map(
        (signature) => `${signature}
{
  RCTBlobManager *blobManager = [_moduleRegistry moduleForName:"BlobModule"];
  RCTDispatchBlobRead(blobManager, reject, ^{`,
      ),
    ],
    forbiddenSubstrings: ['dispatch_async(blobManager.methodQueue'],
    patchedKey: 'react-native@0.88.2',
  },
];

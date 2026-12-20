#include <atomic>
#include <future>
#include <functional>
#include <iostream>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>
#include <react/utils/SimpleThreadSafeCache.h>

using facebook::react::SimpleThreadSafeCache;

void require(bool condition, const char *message) {
  if (!condition) throw std::runtime_error(message);
}

void generatorCanWaitForAnotherCacheReader() {
  SimpleThreadSafeCache<int, std::string, 3> cache;
  cache.get(1, [] { return std::string("warm"); });
  std::promise<void> generating;
  std::promise<void> readerFinished;
  auto readerReady = readerFinished.get_future();
  std::thread producer([&] {
    cache.get(2, [&] {
      generating.set_value();
      readerReady.wait();
      return std::string("new");
    });
  });
  generating.get_future().wait();
  // Models the main thread measuring cached text while the JS producer waits
  // for a main-thread NSTextStorage notification. The old cache deadlocks here.
  require(cache.get(1, [] { return std::string("wrong"); }) == "warm", "cache hit changed");
  readerFinished.set_value();
  producer.join();
  require(cache.get(2) == "new", "generated entry missing");
}

void concurrentWinnerRemainsMostRecentlyUsed() {
  SimpleThreadSafeCache<int, std::string, 3> cache;
  cache.get(1, [] { return std::string("one"); });
  std::promise<void> generating;
  std::promise<void> finishGenerating;
  auto mayFinish = finishGenerating.get_future();
  std::string producerResult;
  std::thread producer([&] {
    producerResult = cache.get(2, [&] {
      generating.set_value();
      mayFinish.wait();
      return std::string("loser");
    });
  });
  generating.get_future().wait();
  require(cache.get(2, [] { return std::string("winner"); }) == "winner", "winner missing");
  cache.get(3, [] { return std::string("three"); });
  cache.get(1, [] { return std::string("wrong"); });
  finishGenerating.set_value();
  producer.join();
  require(producerResult == "winner", "slow producer replaced the winner");
  cache.get(4, [] { return std::string("four"); });
  require(cache.get(2) == "winner", "second lookup did not refresh winner LRU");
  require(cache.get(3) == "", "wrong entry evicted");
}

void hitsAndExceptionsPreserveTheCache() {
  SimpleThreadSafeCache<int, std::string, 3> cache;
  cache.get(1, [] { return std::string("one"); });
  int generated = 0;
  require(cache.get(1, [&] { ++generated; return std::string("wrong"); }) == "one", "hit changed");
  require(generated == 0, "cache hit generated a value");
  try {
    cache.get(2, []() -> std::string { throw std::runtime_error("expected"); });
    require(false, "generator exception was swallowed");
  } catch (const std::runtime_error &error) {
    require(std::string(error.what()) == "expected", "wrong exception");
  }
  require(cache.get(1) == "one", "exception disturbed an existing entry");
  require(cache.get(2, [] { return std::string("retry"); }) == "retry", "exception prevented retry");
}

void concurrentEvictionReturnsCopies() {
  SimpleThreadSafeCache<int, std::string, 3> cache;
  std::atomic<bool> correct{true};
  std::vector<std::thread> readers;
  for (int reader = 0; reader < 4; ++reader) {
    readers.emplace_back([&, reader] {
      for (int iteration = 0; iteration < 2000; ++iteration) {
        const int key = (iteration + reader) % 11;
        const auto expected = std::to_string(key);
        if (cache.get(key, [&] { return expected; }) != expected) correct = false;
      }
    });
  }
  for (auto &reader : readers) reader.join();
  require(correct, "concurrent eviction invalidated a returned value");
}

struct ReleaseHook {
  std::function<void()> onRelease;
  ~ReleaseHook() { if (onRelease) onRelease(); }
};

void discardedNativeWrapperIsReleasedOutsideLock() {
  SimpleThreadSafeCache<int, std::shared_ptr<ReleaseHook>, 3> cache;
  const auto warm = cache.get(1, [] { return std::make_shared<ReleaseHook>(); });
  std::promise<void> generating;
  std::promise<void> finishGenerating;
  auto mayFinish = finishGenerating.get_future();
  bool released = false;
  std::thread producer([&] {
    cache.get(2, [&] {
      auto losingWrapper = std::make_shared<ReleaseHook>();
      losingWrapper->onRelease = [&] {
        // Models native wrapper destruction reentering text measurement.
        released = cache.get(1, [] { return std::make_shared<ReleaseHook>(); }) == warm;
      };
      generating.set_value();
      mayFinish.wait();
      return losingWrapper;
    });
  });
  generating.get_future().wait();
  cache.get(2, [] { return std::make_shared<ReleaseHook>(); });
  finishGenerating.set_value();
  producer.join();
  require(released, "discarded native wrapper was not released safely");
}

int main(int argc, char **argv) {
  if (argc != 2) return 2;
  const std::string scenario(argv[1]);
  if (scenario == "notification") generatorCanWaitForAnotherCacheReader();
  else if (scenario == "winner") concurrentWinnerRemainsMostRecentlyUsed();
  else if (scenario == "exception") hitsAndExceptionsPreserveTheCache();
  else if (scenario == "eviction") concurrentEvictionReturnsCopies();
  else if (scenario == "release") discardedNativeWrapperIsReleasedOutsideLock();
  else return 2;
  std::cout << scenario << " passed\n";
}

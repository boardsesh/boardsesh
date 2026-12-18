# Match the exact Cocoa SDK staged by the installed RNSentry podspec.
sentry_podspec_path = File.join(__dir__, '../../../node_modules/@sentry/react-native/RNSentry.podspec')
sentry_cocoa_versions = File.read(sentry_podspec_path).scan(/^\s*sentry_cocoa_version\s*=\s*['"](\d+\.\d+\.\d+)['"]/).flatten
raise 'Expected one pinned Cocoa SDK version in RNSentry.podspec' unless sentry_cocoa_versions.length == 1
sentry_cocoa_version = sentry_cocoa_versions.fetch(0)

require 'json'
package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))
Pod::Spec.new do |s|
  s.name = 'ClimbOverlayGPUModulePod'
  s.version = package['version']
  s.summary = package['description']
  s.homepage = 'https://github.com/boardsesh/boardsesh'
  s.license = package['license']
  s.author = 'Boardsesh'
  s.source = { git: 'https://github.com/boardsesh/boardsesh' }
  s.platforms = { ios: '16.4' }
  s.swift_version = '5.9'
  s.source_files = '*.swift'
  s.frameworks = 'UIKit', 'Metal', 'MetalKit'
  # Swift loads BoardRendererModule's Sentry dependency when compiling the
  # overlay. CocoaPods does not inherit the renderer's pod_target_xcconfig.
  s.pod_target_xcconfig = {
    'FRAMEWORK_SEARCH_PATHS[sdk=iphoneos*]' => "$(inherited) \"$(PODS_ROOT)/sentry-xcframeworks/#{sentry_cocoa_version}/Sentry.xcframework/ios-arm64_arm64e\"",
    'FRAMEWORK_SEARCH_PATHS[sdk=iphonesimulator*]' => "$(inherited) \"$(PODS_ROOT)/sentry-xcframeworks/#{sentry_cocoa_version}/Sentry.xcframework/ios-arm64_x86_64-simulator\"",
  }
  s.dependency 'ExpoModulesCore'
  s.dependency 'BoardRendererModule'
end

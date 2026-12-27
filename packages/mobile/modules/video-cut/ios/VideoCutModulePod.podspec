require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name = 'VideoCutModulePod'
  s.version = package['version']
  s.summary = package['description']
  s.homepage = 'https://github.com/boardsesh/boardsesh'
  s.license = package['license']
  s.author = 'Boardsesh'
  s.source = { git: 'https://github.com/boardsesh/boardsesh' }
  s.platforms = { ios: '16.4' }
  s.swift_version = '5.9'
  s.source_files = '*.swift'
  s.frameworks = 'AVFoundation', 'CoreImage', 'CoreMedia', 'CoreVideo', 'ImageIO', 'Photos', 'UIKit'
  s.libraries = 'z'
  s.dependency 'ExpoModulesCore'
  # Its open videos of the phone's library.
  s.dependency 'VideoIntakeModulePod'
end

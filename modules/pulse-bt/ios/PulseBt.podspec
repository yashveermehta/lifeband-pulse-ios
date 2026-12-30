require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', '..', '..', 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'PulseBt'
  s.version        = package['version'] || '1.1.0'
  s.summary        = 'Pulse Mobile Bluetooth & Life Band BLE module'
  s.description    = 'CoreBluetooth driver for HealthWear / Yucheng Life Band.'
  s.license        = 'MIT'
  s.author         = 'Pulse Mobile'
  s.homepage       = 'https://github.com/yashveermehta/lifeband-pulse-ios'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'CoreBluetooth'

  s.source_files = '*.swift'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end

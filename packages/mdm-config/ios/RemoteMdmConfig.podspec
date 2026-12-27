// SPDX-License-Identifier: Apache-2.0
require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'RemoteMdmConfig'
  s.version        = package['version']
  s.summary        = 'OS MDM Managed App Config, native Ed25519 CryptoKit verifier, and synchronous privacy curtain.'
  s.license        = 'Apache-2.0'
  s.author         = 'Diverge Remote Authors'
  s.homepage       = 'https://github.com/divergedev/remote'
  s.platforms      = { :ios => '17.4' }
  s.swift_version  = '5.9'
  s.source         = { :git => 'https://github.com/divergedev/remote.git', :tag => s.version.to_s }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'CryptoKit', 'UIKit'
  s.source_files = '**/*.{h,m,swift}'
end

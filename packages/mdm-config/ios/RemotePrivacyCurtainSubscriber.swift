// SPDX-License-Identifier: Apache-2.0
import ExpoModulesCore
import UIKit

/// Synchronous iOS privacy curtain attached in applicationWillResignActive before
/// iOS captures the app switcher snapshot (v2.2 §4.3).
public final class RemotePrivacyCurtainSubscriber: ExpoAppDelegateSubscriber {
  private static let curtainTag = 0x524D4354 // "RMCT"
  private var curtainGeneration: UInt64 = 0

  public func applicationWillResignActive(_ application: UIApplication) {
    let block = {
      self.curtainGeneration &+= 1
      for window in Self.foregroundWindows(for: application) {
        if let existing = window.viewWithTag(Self.curtainTag) {
          existing.isHidden = false
          window.bringSubviewToFront(existing)
          continue
        }
        let curtain = UIView(frame: window.bounds)
        curtain.tag = Self.curtainTag
        curtain.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        curtain.backgroundColor = .systemBackground
        curtain.isAccessibilityElement = true
        curtain.accessibilityLabel = "Session content hidden"
        window.addSubview(curtain)
        window.bringSubviewToFront(curtain)
      }
    }
    if Thread.isMainThread {
      block()
    } else {
      DispatchQueue.main.sync(execute: block)
    }
  }

  public func applicationDidBecomeActive(_ application: UIApplication) {
    let removeBlock = { [weak self] (expectedGen: UInt64) in
      guard let self = self,
            self.curtainGeneration == expectedGen,
            application.applicationState == .active
      else {
        return
      }
      for scene in application.connectedScenes.compactMap({ $0 as? UIWindowScene }) {
        for window in scene.windows {
          window.viewWithTag(Self.curtainTag)?.removeFromSuperview()
        }
      }
    }
    if Thread.isMainThread {
      let gen = self.curtainGeneration
      DispatchQueue.main.async {
        removeBlock(gen)
      }
    } else {
      DispatchQueue.main.async { [weak self] in
        guard let self = self else { return }
        removeBlock(self.curtainGeneration)
      }
    }
  }

  private static func foregroundWindows(for application: UIApplication) -> [UIWindow] {
    let scenes = application.connectedScenes.compactMap { $0 as? UIWindowScene }
    var windows: [UIWindow] = []
    for scene in scenes where scene.activationState == .foregroundActive || scene.activationState == .foregroundInactive {
      windows.append(contentsOf: scene.windows)
    }
    return windows
  }
}

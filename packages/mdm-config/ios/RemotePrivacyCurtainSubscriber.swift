// SPDX-License-Identifier: Apache-2.0
import ExpoModulesCore
import UIKit

/// Synchronous iOS privacy curtain attached in applicationWillResignActive before
/// iOS captures the app switcher snapshot (v2.2 §4.3).
public final class RemotePrivacyCurtainSubscriber: ExpoAppDelegateSubscriber {
  private static let curtainTag = 0x524D4354 // "RMCT"
  private weak var curtainView: UIView?

  public func applicationWillResignActive(_ application: UIApplication) {
    let block = {
      guard let window = Self.activeWindow(for: application) else { return }
      if let existing = window.viewWithTag(Self.curtainTag) {
        existing.isHidden = false
        window.bringSubviewToFront(existing)
        self.curtainView = existing
        return
      }
      let curtain = UIView(frame: window.bounds)
      curtain.tag = Self.curtainTag
      curtain.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      curtain.backgroundColor = .systemBackground
      curtain.isAccessibilityElement = true
      curtain.accessibilityLabel = "Session content hidden"
      window.addSubview(curtain)
      window.bringSubviewToFront(curtain)
      self.curtainView = curtain
    }
    if Thread.isMainThread {
      block()
    } else {
      DispatchQueue.main.sync(execute: block)
    }
  }

  public func applicationDidBecomeActive(_ application: UIApplication) {
    DispatchQueue.main.async { [weak self] in
      if let view = self?.curtainView {
        view.removeFromSuperview()
        self?.curtainView = nil
      }
      if let window = Self.activeWindow(for: application),
         let tagged = window.viewWithTag(Self.curtainTag) {
        tagged.removeFromSuperview()
      }
    }
  }

  private static func activeWindow(for application: UIApplication) -> UIWindow? {
    let scenes = application.connectedScenes.compactMap { $0 as? UIWindowScene }
    for scene in scenes where scene.activationState == .foregroundActive || scene.activationState == .foregroundInactive {
      if let key = scene.windows.first(where: { $0.isKeyWindow }) {
        return key
      }
      if let first = scene.windows.first {
        return first
      }
    }
    return nil
  }
}

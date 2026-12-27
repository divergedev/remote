// SPDX-License-Identifier: Apache-2.0
import CryptoKit
import ExpoModulesCore
import Foundation

private let kManagedConfigKey = "com.apple.configuration.managed"

public final class RemoteMdmConfigModule: Module {
  private var observer: NSObjectProtocol?
  private let snapshotLock = NSLock()
  private var lastSnapshotJSON: String = ""

  deinit {
    let obs: NSObjectProtocol?
    snapshotLock.lock()
    obs = observer
    observer = nil
    snapshotLock.unlock()
    if let obs = obs {
      NotificationCenter.default.removeObserver(obs)
    }
  }

  public func definition() -> ModuleDefinition {
    Name("RemoteMdmConfig")

    Events("onManagedConfigChanged")

    OnStartObserving {
      self.snapshotLock.lock()
      if self.observer != nil {
        self.snapshotLock.unlock()
        return
      }
      let newObserver = NotificationCenter.default.addObserver(
        forName: UserDefaults.didChangeNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        guard let self = self else { return }
        let dict = self.readManagedDictionary()
        let nextJSON = self.canonicalSnapshot(dict)
        let changed: Bool = {
          self.snapshotLock.lock()
          defer { self.snapshotLock.unlock() }
          if nextJSON != self.lastSnapshotJSON {
            self.lastSnapshotJSON = nextJSON
            return true
          }
          return false
        }()
        if changed {
          self.sendEvent("onManagedConfigChanged", [
            "config": dict ?? NSNull()
          ])
        }
      }
      self.observer = newObserver
      self.snapshotLock.unlock()
    }

    OnStopObserving {
      var obs: NSObjectProtocol?
      self.snapshotLock.lock()
      obs = self.observer
      self.observer = nil
      self.snapshotLock.unlock()
      if let obs = obs {
        NotificationCenter.default.removeObserver(obs)
      }
    }

    Function("getManagedConfig") { () -> [String: Any]? in
      let dict = self.readManagedDictionary()
      let nextJSON = self.canonicalSnapshot(dict)
      self.snapshotLock.lock()
      self.lastSnapshotJSON = nextJSON
      self.snapshotLock.unlock()
      return dict
    }

    Function("verifyEd25519Native") { (pubKeyBase64Url: String, messageBase64: String, signatureBase64Url: String) -> Bool in
      guard
        let pubKeyData = Self.decodeBase64Url(pubKeyBase64Url),
        pubKeyData.count == 32,
        let sigData = Self.decodeBase64Url(signatureBase64Url),
        sigData.count == 64,
        let msgData = Data(base64Encoded: messageBase64)
      else {
        return false
      }
      do {
        let publicKey = try Curve25519.Signing.PublicKey(rawRepresentation: pubKeyData)
        return publicKey.isValidSignature(sigData, for: msgData)
      } catch {
        return false
      }
    }
  }

  private func readManagedDictionary() -> [String: Any]? {
    guard let raw = UserDefaults.standard.dictionary(forKey: kManagedConfigKey), !raw.isEmpty else {
      return nil
    }
    return raw
  }

  private func canonicalSnapshot(_ dict: [String: Any]?) -> String {
    guard let dict = dict, JSONSerialization.isValidJSONObject(dict),
          let data = try? JSONSerialization.data(withJSONObject: dict, options: [.sortedKeys]),
          let str = String(data: data, encoding: .utf8)
    else {
      return ""
    }
    return str
  }

  private static func base64UrlValue(_ byte: UInt8) -> Int? {
    if byte >= 65 && byte <= 90 { return Int(byte - 65) }       // A-Z
    if byte >= 97 && byte <= 122 { return Int(byte - 97 + 26) } // a-z
    if byte >= 48 && byte <= 57 { return Int(byte - 48 + 52) }  // 0-9
    if byte == 45 { return 62 }                                  // -
    if byte == 95 { return 63 }                                  // _
    return nil
  }

  private static func decodeBase64Url(_ raw: String) -> Data? {
    guard !raw.isEmpty else {
      return nil
    }
    var lastVal = 0
    for byte in raw.utf8 {
      guard let v = base64UrlValue(byte) else {
        return nil
      }
      lastVal = v
    }
    var b64 = raw
      .replacingOccurrences(of: "-", with: "+")
      .replacingOccurrences(of: "_", with: "/")
    let rem = b64.count % 4
    if rem == 2 {
      if (lastVal & 0x0f) != 0 { return nil }
      b64.append("==")
    } else if rem == 3 {
      if (lastVal & 0x03) != 0 { return nil }
      b64.append("=")
    } else if rem == 1 {
      return nil
    }
    return Data(base64Encoded: b64)
  }
}

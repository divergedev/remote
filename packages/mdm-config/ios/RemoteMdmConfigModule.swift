// SPDX-License-Identifier: Apache-2.0
import CryptoKit
import ExpoModulesCore
import Foundation

private let kManagedConfigKey = "com.apple.configuration.managed"

public final class RemoteMdmConfigModule: Module {
  private var observer: NSObjectProtocol?
  private var lastSnapshotJSON: String = ""

  public func definition() -> ModuleDefinition {
    Name("RemoteMdmConfig")

    Events("onManagedConfigChanged")

    OnStartObserving {
      self.observer = NotificationCenter.default.addObserver(
        forName: UserDefaults.didChangeNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        guard let self = self else { return }
        let dict = self.readManagedDictionary()
        let nextJSON = self.canonicalSnapshot(dict)
        if nextJSON != self.lastSnapshotJSON {
          self.lastSnapshotJSON = nextJSON
          self.sendEvent("onManagedConfigChanged", [
            "config": dict as Any
          ])
        }
      }
    }

    OnStopObserving {
      if let obs = self.observer {
        NotificationCenter.default.removeObserver(obs)
        self.observer = nil
      }
    }

    Function("getManagedConfig") { () -> [String: Any]? in
      let dict = self.readManagedDictionary()
      self.lastSnapshotJSON = self.canonicalSnapshot(dict)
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

  private static func decodeBase64Url(_ raw: String) -> Data? {
    var b64 = raw.trimmingCharacters(in: .whitespacesAndNewlines)
      .replacingOccurrences(of: "-", with: "+")
      .replacingOccurrences(of: "_", with: "/")
    let rem = b64.count % 4
    if rem == 2 {
      b64.append("==")
    } else if rem == 3 {
      b64.append("=")
    } else if rem == 1 {
      return nil
    }
    return Data(base64Encoded: b64)
  }
}

internal import ExpoAppIntents
import Foundation

/// The two answers the app has ready ("next" and "pick"), as it last loaded them. They need no
/// connection. Older than a day, the answer says from when it is.
enum Answers {
  static let signedOut = "Open metareel and sign in first."

  /// The account the answers belong to: a tick or log carries it, and the app drops one of another account.
  static func owner() async -> String {
    let all = try? await AppIntentEntityStore.shared.entities(ofKind: "answer")
    return all?.first?.metadata["owner"] ?? ""
  }

  static func say(_ id: String, now: Date = Date()) async -> String {
    guard let r = try? await AppIntentEntityStore.shared.entities(ofKind: "answer", matching: [id]).first else {
      return signedOut
    }
    guard let at = r.metadata["at"].flatMap(Double.init).map({ Date(timeIntervalSince1970: $0 / 1000) }),
      now.timeIntervalSince(at) > 24 * 60 * 60
    else { return r.title }
    let day = at.formatted(.dateTime.day().month(.wide))
    return "As of \(day), when metareel last loaded: \(r.title)"
  }
}

/// What Siri has already ticked, until the app has run and moved the show on: saying it twice must
/// not sound like two episodes.
enum Ticked {
  private static let key = "metareel.siri.ticked"

  static func has(_ show: ShowEntity) -> Bool {
    let all = UserDefaults.standard.dictionary(forKey: key) as? [String: String]
    return all?[show.id] == "\(show.season)-\(show.episode)"
  }

  static func add(_ show: ShowEntity) {
    var all = UserDefaults.standard.dictionary(forKey: key) as? [String: String] ?? [:]
    all[show.id] = "\(show.season)-\(show.episode)"
    UserDefaults.standard.set(all, forKey: key)
  }
}

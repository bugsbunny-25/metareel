import AppIntents
internal import ExpoAppIntents
import Foundation

// What Siri can name: the shows you're watching, the films on your watchlist and your lists. The app
// writes them whenever it loads them (src/assistant/native.ios.ts) and empties them on sign-out.

private func matches(_ title: String, _ said: String) -> Bool {
  title.range(of: said, options: [.caseInsensitive, .diacriticInsensitive]) != nil
}

private func records(_ kind: String, matching said: String) async throws -> [AppIntentEntityRecord] {
  let text = said.trimmingCharacters(in: .whitespacesAndNewlines)
  guard !text.isEmpty else { return [] }
  return try await AppIntentEntityStore.shared.entities(ofKind: kind).filter { matches($0.title, text) }
}

struct ShowEntity: AppEntity {
  static let typeDisplayRepresentation: TypeDisplayRepresentation = "Show"
  static let defaultQuery = ShowQuery()

  let id: String
  let title: String
  let subtitle: String
  let season: Int
  let episode: Int

  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(title)", subtitle: "\(subtitle)")
  }

  init(_ r: AppIntentEntityRecord) {
    id = r.id
    title = r.title
    subtitle = r.subtitle ?? ""
    season = Int(r.metadata["season"] ?? "") ?? 0
    episode = Int(r.metadata["episode"] ?? "") ?? 0
  }
}

struct ShowQuery: EntityStringQuery {
  func entities(for identifiers: [String]) async throws -> [ShowEntity] {
    try await AppIntentEntityStore.shared.entities(ofKind: "show", matching: identifiers).map(ShowEntity.init)
  }
  func suggestedEntities() async throws -> [ShowEntity] {
    try await AppIntentEntityStore.shared.entities(ofKind: "show").map(ShowEntity.init)
  }
  func entities(matching string: String) async throws -> [ShowEntity] {
    try await records("show", matching: string).map(ShowEntity.init)
  }
}

struct FilmEntity: AppEntity {
  static let typeDisplayRepresentation: TypeDisplayRepresentation = "Film"
  static let defaultQuery = FilmQuery()

  let id: String
  let title: String
  let subtitle: String

  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(title)", subtitle: "\(subtitle)")
  }

  init(_ r: AppIntentEntityRecord) {
    id = r.id
    title = r.title
    subtitle = r.subtitle ?? ""
  }
}

struct FilmQuery: EntityStringQuery {
  func entities(for identifiers: [String]) async throws -> [FilmEntity] {
    try await AppIntentEntityStore.shared.entities(ofKind: "film", matching: identifiers).map(FilmEntity.init)
  }
  func suggestedEntities() async throws -> [FilmEntity] {
    try await AppIntentEntityStore.shared.entities(ofKind: "film").map(FilmEntity.init)
  }
  func entities(matching string: String) async throws -> [FilmEntity] {
    try await records("film", matching: string).map(FilmEntity.init)
  }
}

struct ListEntity: AppEntity {
  static let typeDisplayRepresentation: TypeDisplayRepresentation = "List"
  static let defaultQuery = ListQuery()

  let id: String
  let title: String
  let subtitle: String

  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(title)", subtitle: "\(subtitle)")
  }

  init(_ r: AppIntentEntityRecord) {
    id = r.id
    title = r.title
    subtitle = r.subtitle ?? ""
  }
}

struct ListQuery: EntityStringQuery {
  func entities(for identifiers: [String]) async throws -> [ListEntity] {
    try await AppIntentEntityStore.shared.entities(ofKind: "list", matching: identifiers).map(ListEntity.init)
  }
  func suggestedEntities() async throws -> [ListEntity] {
    try await AppIntentEntityStore.shared.entities(ofKind: "list").map(ListEntity.init)
  }
  func entities(matching string: String) async throws -> [ListEntity] {
    try await records("list", matching: string).map(ListEntity.init)
  }
}

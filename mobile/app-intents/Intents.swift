import AppIntents
internal import ExpoAppIntents
import Foundation

// The six actions (docs/design/app-spec.html, Siri and Shortcuts). What a tick or a log changes is
// kept by expo-app-intents with the time it was said; src/assistant/intents.ts queues it in the
// outbox when the app next runs. Renaming a type or a parameter breaks shortcuts people have made.

struct WhatsNextIntent: AppIntent {
  static let title: LocalizedStringResource = "What’s next"
  static let description = IntentDescription("Reads the next episodes of your shows.")

  func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
    let text = await Answers.say("next")
    return .result(value: text, dialog: "\(text)")
  }
}

struct WhatToWatchIntent: AppIntent {
  static let title: LocalizedStringResource = "What should I watch"
  static let description = IntentDescription("Gives tonight’s pick, and why.")

  func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
    let text = await Answers.say("pick")
    return .result(value: text, dialog: "\(text)")
  }
}

struct MarkWatchedIntent: AppIntent {
  static let title: LocalizedStringResource = "Mark next episode watched"
  static let description = IntentDescription("Ticks the next episode of a show you’re watching.")
  static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

  @Parameter(title: "Show", requestValueDialog: "Which show?")
  var show: ShowEntity

  static var parameterSummary: some ParameterSummary {
    Summary("Mark the next episode of \(\.$show) watched")
  }

  func perform() async throws -> some IntentResult & ProvidesDialog {
    let code = "season \(show.season) episode \(show.episode)"
    if Ticked.has(show) {
      return .result(dialog: "\(show.title) \(code) is already marked. Open metareel to go on to the next one.")
    }
    await AppIntentDispatcher.shared.dispatch(
      name: "markWatched",
      params: [
        "owner": .string(await Answers.owner()),
        "show": .string(show.id),
        "title": .string(show.title),
        "season": .int(show.season),
        "episode": .int(show.episode),
      ]
    )
    Ticked.add(show)
    return .result(dialog: "Watched \(show.title), \(code). It syncs when metareel next runs.")
  }
}

struct LogFilmIntent: AppIntent {
  static let title: LocalizedStringResource = "Log a film"
  static let description = IntentDescription("Logs a film from your watchlist as watched just now, without stars.")
  static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

  @Parameter(title: "Film", requestValueDialog: "Which film?")
  var film: FilmEntity

  static var parameterSummary: some ParameterSummary {
    Summary("Log \(\.$film)")
  }

  func perform() async throws -> some IntentResult & ProvidesDialog {
    await AppIntentDispatcher.shared.dispatch(
      name: "logFilm",
      params: ["owner": .string(await Answers.owner()), "id": .string(film.id), "title": .string(film.title)]
    )
    return .result(dialog: "Watched \(film.title). It syncs when metareel next runs, and you can add stars there.")
  }
}

struct SearchTitlesIntent: AppIntent {
  static let title: LocalizedStringResource = "Search"
  static let description = IntentDescription("Opens metareel on the results for a title.")
  static let openAppWhenRun = true

  @Parameter(title: "Title", requestValueDialog: "Which film or show?")
  var text: String

  static var parameterSummary: some ParameterSummary {
    Summary("Search for \(\.$text)")
  }

  func perform() async throws -> some IntentResult {
    await AppIntentDispatcher.shared.dispatch(name: "search", params: ["text": .string(text)])
    return .result()
  }
}

struct OpenListIntent: AppIntent {
  static let title: LocalizedStringResource = "Open a list"
  static let description = IntentDescription("Opens one of your lists.")
  static let openAppWhenRun = true

  @Parameter(title: "List", requestValueDialog: "Which list?")
  var list: ListEntity

  static var parameterSummary: some ParameterSummary {
    Summary("Open \(\.$list)")
  }

  func perform() async throws -> some IntentResult {
    await AppIntentDispatcher.shared.dispatch(
      name: "openList", params: ["owner": .string(await Answers.owner()), "id": .string(list.id)])
    return .result()
  }
}

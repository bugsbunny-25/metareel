import AppIntents

/// What you can say. Phrases are fixed when the app is built: each needs the app's name, and at most
/// one parameter.
struct AppShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: WhatsNextIntent(),
      phrases: ["What’s next in \(.applicationName)", "What do I watch next in \(.applicationName)"],
      shortTitle: "What’s next",
      systemImageName: "tv"
    )
    AppShortcut(
      intent: WhatToWatchIntent(),
      phrases: ["What should I watch in \(.applicationName)", "Pick something to watch in \(.applicationName)"],
      shortTitle: "What should I watch",
      systemImageName: "sparkles.tv"
    )
    AppShortcut(
      intent: MarkWatchedIntent(),
      phrases: [
        "Mark \(\.$show) watched in \(.applicationName)",
        "I watched \(\.$show) in \(.applicationName)",
        "Mark an episode watched in \(.applicationName)",
      ],
      shortTitle: "Mark watched",
      systemImageName: "checkmark.circle"
    )
    AppShortcut(
      intent: LogFilmIntent(),
      phrases: ["Log a film in \(.applicationName)", "Log \(\.$film) in \(.applicationName)"],
      shortTitle: "Log a film",
      systemImageName: "film"
    )
    AppShortcut(
      intent: SearchTitlesIntent(),
      phrases: ["Search in \(.applicationName)", "Search \(.applicationName)"],
      shortTitle: "Search",
      systemImageName: "magnifyingglass"
    )
    AppShortcut(
      intent: OpenListIntent(),
      phrases: ["Open a list in \(.applicationName)", "Open \(\.$list) in \(.applicationName)"],
      shortTitle: "Open a list",
      systemImageName: "list.bullet"
    )
  }
}

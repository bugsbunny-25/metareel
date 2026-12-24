internal import ExpoAppIntents
internal import ExpoModulesCore

/// Connects AppShortcuts to expo-app-intents, which can't see the app's own types: when a catalog
/// changes, Siri relearns the names in the phrases.
@ExpoModule("AppIntentsSetup")
final class AppIntentsSetup: Module {
  override func didCreate() {
    Task {
      await AppIntentDispatcher.shared.setShortcutsRefreshHandler {
        AppShortcuts.updateAppShortcutParameters()
      }
      AppShortcuts.updateAppShortcutParameters()
    }
  }
}

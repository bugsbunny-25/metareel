package expo.modules.gestureexclusion

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class GestureExclusionModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("GestureExclusion")

    View(GestureExclusionView::class) {
      Prop("enabled") { view: GestureExclusionView, enabled: Boolean ->
        view.setExclusionEnabled(enabled)
      }
    }
  }
}

package expo.modules.softmask

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class SoftMaskModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SoftMask")

    View(SoftMaskView::class) {
      Prop("from") { view: SoftMaskView, from: Float -> view.from = from }
      Prop("to") { view: SoftMaskView, to: Float -> view.to = to }
      OnViewDidUpdateProps { view: SoftMaskView -> view.updateGradient() }
    }
  }
}

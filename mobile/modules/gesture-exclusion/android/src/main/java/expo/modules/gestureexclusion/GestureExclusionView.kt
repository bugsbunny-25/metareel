package expo.modules.gestureexclusion

import android.content.Context
import android.graphics.Rect
import android.os.Build
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

/**
 * Leaf view that registers its bounds with Android's View.setSystemGestureExclusionRects
 * (API 29+) so horizontal drag controls near the screen edge (like the Stars scrubber)
 * receive drags instead of triggering Android's edge-to-edge system back gesture.
 */
class GestureExclusionView(
  context: Context,
  appContext: AppContext,
) : ExpoView(context, appContext) {
  private var exclusionEnabled = true

  fun setExclusionEnabled(enabled: Boolean) {
    if (exclusionEnabled == enabled) return
    exclusionEnabled = enabled
    updateExclusionRects()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    updateExclusionRects()
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    super.onLayout(changed, l, t, r, b)
    updateExclusionRects()
  }

  private fun updateExclusionRects() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
    systemGestureExclusionRects =
      if (exclusionEnabled && width > 0 && height > 0) {
        listOf(Rect(0, 0, width, height))
      } else {
        emptyList()
      }
  }
}

package expo.modules.softmask

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Shader
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

/** Draws its children, then keeps of them only what the gradient covers. */
class SoftMaskView(
  context: Context,
  appContext: AppContext,
) : ExpoView(context, appContext) {
  var from = 0f
  var to = 1f

  private val paint = Paint().apply { xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_IN) }

  fun updateGradient() {
    if (height == 0) return
    paint.shader = LinearGradient(0f, height * from, 0f, height * to, Color.TRANSPARENT, Color.BLACK, Shader.TileMode.CLAMP)
    invalidate()
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    updateGradient()
  }

  override fun dispatchDraw(canvas: Canvas) {
    val layer = canvas.saveLayer(0f, 0f, width.toFloat(), height.toFloat(), null)
    super.dispatchDraw(canvas)
    canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), paint)
    canvas.restoreToCount(layer)
  }
}

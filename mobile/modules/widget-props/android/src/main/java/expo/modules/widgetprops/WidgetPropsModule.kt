package expo.modules.widgetprops

import android.content.Context
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * What a widget shows right now, as JSON. A button in a widget changes its
 * props without the app running, and expo-widgets keeps them here
 * (WidgetsStorage.kt and WidgetObject.kt in expo-widgets 59) but has no way to
 * read them on Android. Check the two names when upgrading expo-widgets.
 */
class WidgetPropsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("WidgetProps")

    Function("read") { widget: String ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      context.applicationContext
        .getSharedPreferences("expo.modules.widgets", Context.MODE_PRIVATE)
        .getString("__expo_widgets_${widget}_props", null)
    }
  }
}

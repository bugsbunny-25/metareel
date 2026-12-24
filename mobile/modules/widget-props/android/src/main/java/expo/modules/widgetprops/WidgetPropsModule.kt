package expo.modules.widgetprops

import android.content.Context
import io.github.expo.modules.v2.ExpoModule
import io.github.expo.modules.v2.JS
import io.github.expo.modules.v2.Module
import io.github.expo.modules.v2.react.androidContext

/**
 * What a widget shows right now, as JSON. A button in a widget changes its
 * props without the app running, and expo-widgets keeps them here
 * (WidgetsStorage.kt and WidgetObject.kt in expo-widgets 59) but has no way to
 * read them on Android. Check the two names when upgrading expo-widgets.
 */
@ExpoModule("WidgetProps")
class WidgetPropsModule : Module() {
  @JS
  fun read(widget: String): String? =
    androidContext.applicationContext
      .getSharedPreferences("expo.modules.widgets", Context.MODE_PRIVATE)
      .getString("__expo_widgets_${widget}_props", null)
}

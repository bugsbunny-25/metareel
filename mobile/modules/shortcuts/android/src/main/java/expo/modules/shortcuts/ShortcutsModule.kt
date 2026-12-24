package expo.modules.shortcuts

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import io.github.expo.modules.v2.Event
import io.github.expo.modules.v2.ExpoModule
import io.github.expo.modules.v2.JS
import io.github.expo.modules.v2.Module
import io.github.expo.modules.v2.Record
import io.github.expo.modules.v2.react.androidContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Record
data class Shortcut(
  /** next | log | watchlist | search: it also names the icon. */
  val id: String = "",
  val label: String = "",
  val longLabel: String = "",
  val url: String = "",
)

@ExpoModule("Shortcuts")
class ShortcutsModule : Module() {
  private val app: Context
    get() = androidContext.applicationContext

  /** One write at a time, in the order JS asked: a sign-out must not be overtaken by the load before it. */
  private val writes = Dispatchers.IO.limitedParallelism(1)

  @Event(name = "onAction")
  private val onAction = event<Map<String, String>>(
    onStartObserving = { listen() },
    onStopObserving = { Assistant.onAction = null },
  )

  private fun listen() {
    Assistant.onAction = { onAction(emptyMap()) }
  }

  /** Replaces the shortcuts on the app's icon; one dragged to the home screen changes with it. */
  @JS
  suspend fun setShortcuts(list: List<Shortcut>) = withContext(writes) {
    val items = list.mapIndexed { i, s -> info(s, i) }
    ShortcutManagerCompat.setDynamicShortcuts(app, items)
    // One on the home screen that is gone here would open another account's page.
    val gone = ShortcutManagerCompat.getShortcuts(app, ShortcutManagerCompat.FLAG_MATCH_PINNED).map { it.id } - list.map { it.id }.toSet()
    if (gone.isNotEmpty()) ShortcutManagerCompat.disableShortcuts(app, gone, "Sign in to metareel first")
    ShortcutManagerCompat.enableShortcuts(app, items)
    Unit
  }

  @JS
  suspend fun publish(json: String?) = withContext(writes) { Assistant.publish(app, json) }

  @JS
  fun pending(): String = Assistant.pending(app)

  @JS
  fun remove(id: String) = Assistant.remove(app, id)

  private fun info(s: Shortcut, rank: Int): ShortcutInfoCompat {
    val icon = when (s.id) {
      "next" -> R.drawable.shortcut_next
      "log" -> R.drawable.shortcut_log
      "watchlist" -> R.drawable.shortcut_watchlist
      else -> R.drawable.shortcut_search
    }
    return ShortcutInfoCompat.Builder(app, s.id)
      .setShortLabel(s.label)
      .setLongLabel(s.longLabel)
      .setIcon(IconCompat.createWithResource(app, icon))
      .setIntent(Intent(Intent.ACTION_VIEW, Uri.parse(s.url)).setPackage(app.packageName))
      .setRank(rank)
      .build()
  }
}

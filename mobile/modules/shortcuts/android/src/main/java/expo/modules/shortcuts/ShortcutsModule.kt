package expo.modules.shortcuts

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class Shortcut : Record {
  /** next | log | watchlist | search: it also names the icon. */
  @Field
  val id: String = ""

  @Field
  val label: String = ""

  @Field
  val longLabel: String = ""

  @Field
  val url: String = ""
}

class ShortcutsModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("Shortcuts")
    Events("onAction")

    OnStartObserving { Assistant.onAction = { sendEvent("onAction") } }
    OnStopObserving { Assistant.onAction = null }

    /** Replaces the shortcuts on the app's icon; one dragged to the home screen changes with it. */
    AsyncFunction("setShortcuts") { list: List<Shortcut> ->
      val items = list.mapIndexed { i, s -> info(s, i) }
      ShortcutManagerCompat.setDynamicShortcuts(context, items)
      // One on the home screen that is gone here would open another account's page.
      val gone = ShortcutManagerCompat.getShortcuts(context, ShortcutManagerCompat.FLAG_MATCH_PINNED).map { it.id } - list.map { it.id }.toSet()
      if (gone.isNotEmpty()) ShortcutManagerCompat.disableShortcuts(context, gone, "Sign in to metareel first")
      ShortcutManagerCompat.enableShortcuts(context, items)
    }

    AsyncFunction("publish") { json: String? -> Assistant.publish(context, json) }

    Function("pending") { Assistant.pending(context) }

    Function("remove") { id: String -> Assistant.remove(context, id) }
  }

  private fun info(s: Shortcut, rank: Int): ShortcutInfoCompat {
    val icon = when (s.id) {
      "next" -> R.drawable.shortcut_next
      "log" -> R.drawable.shortcut_log
      "watchlist" -> R.drawable.shortcut_watchlist
      else -> R.drawable.shortcut_search
    }
    return ShortcutInfoCompat.Builder(context, s.id)
      .setShortLabel(s.label)
      .setLongLabel(s.longLabel)
      .setIcon(IconCompat.createWithResource(context, icon))
      .setIntent(Intent(Intent.ACTION_VIEW, Uri.parse(s.url)).setPackage(context.packageName))
      .setRank(rank)
      .build()
  }
}

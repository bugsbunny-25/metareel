package expo.modules.shortcuts

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * What the app functions answer from, and what they were asked to do. The app writes the first
 * whenever it loads its data (src/assistant) and empties it on sign-out; it queues the second in
 * its outbox when it next runs.
 */
internal object Assistant {
  private const val PREFS = "metareel.assistant"
  private const val SNAPSHOT = "snapshot"
  private const val PENDING = "pending"
  private const val MAX_PENDING = 100

  /** Set while the app is running, so a tick is sent at once. */
  @Volatile
  var onAction: (() -> Unit)? = null

  private fun prefs(context: Context) = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun publish(context: Context, json: String?) {
    prefs(context).edit().apply { if (json == null) remove(SNAPSHOT) else putString(SNAPSHOT, json) }.apply()
  }

  fun snapshot(context: Context): JSONObject? = prefs(context).getString(SNAPSHOT, null)?.let { runCatching { JSONObject(it) }.getOrNull() }

  fun pending(context: Context): String = prefs(context).getString(PENDING, null) ?: "[]"

  @Synchronized
  fun add(context: Context, name: String, params: JSONObject) {
    val all = JSONArray(pending(context))
    val kept = JSONArray()
    for (i in maxOf(0, all.length() - MAX_PENDING + 1) until all.length()) kept.put(all.get(i))
    kept.put(JSONObject().put("id", UUID.randomUUID().toString()).put("name", name).put("params", params).put("createdAt", System.currentTimeMillis()))
    prefs(context).edit().putString(PENDING, kept.toString()).commit()
    onAction?.invoke()
  }

  @Synchronized
  fun remove(context: Context, id: String) {
    val all = JSONArray(pending(context))
    val kept = JSONArray()
    for (i in 0 until all.length()) all.getJSONObject(i).let { if (it.getString("id") != id) kept.put(it) }
    prefs(context).edit().putString(PENDING, kept.toString()).commit()
  }

  /** Whether this episode is already waiting: asked twice, it is one tick. */
  fun waiting(context: Context, show: String, season: Int, episode: Int): Boolean {
    val all = JSONArray(pending(context))
    return (0 until all.length()).any {
      val p = all.getJSONObject(it).getJSONObject("params")
      p.optString("show") == show && p.optInt("season") == season && p.optInt("episode") == episode
    }
  }
}

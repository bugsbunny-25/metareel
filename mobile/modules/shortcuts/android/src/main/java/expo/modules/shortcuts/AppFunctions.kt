package expo.modules.shortcuts

import android.app.KeyguardManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.annotation.RequiresApi
import androidx.appfunctions.AppFunctionDeniedException
import androidx.appfunctions.AppFunctionElementNotFoundException
import androidx.appfunctions.AppFunctionInvalidArgumentException
import androidx.appfunctions.AppFunctionSerializable
import androidx.appfunctions.AppFunctionService
import androidx.appfunctions.AppFunctionServiceEntryPoint
import androidx.appfunctions.AppFunctionDeclaration
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.text.DateFormat
import java.util.Date

/** What to tell the user. */
@AppFunctionSerializable(isDescribedByKDoc = true)
data class Answer(
  /** A sentence to read out as it is. */
  val text: String,
)

/** A page of metareel to open for the user. */
@AppFunctionSerializable(isDescribedByKDoc = true)
data class OpenPage(
  /** What the page shows. */
  val text: String,
  /** Opens the page in metareel. */
  val open: PendingIntent,
)

/** The same six actions Siri has (app-intents/), for Android 16 and later. */
@RequiresApi(36)
@AppFunctionServiceEntryPoint(
  serviceName = "MetareelAppFunctionService",
  appFunctionXmlFileName = "metareel_app_function_service",
)
abstract class BaseMetareelAppFunctionService : AppFunctionService() {
  /**
   * Says which episodes come next in the shows the user is watching.
   *
   * @return The next episode of up to three shows.
   */
  @AppFunctionDeclaration(isDescribedByKDoc = true)
  suspend fun whatsNext(): Answer = reading { Answer(dated(it, it.getString("next"))) }

  /**
   * Suggests one film or episode for tonight, with the reason.
   *
   * @return The suggestion.
   */
  @AppFunctionDeclaration(isDescribedByKDoc = true)
  suspend fun whatToWatch(): Answer = reading { Answer(dated(it, it.getString("pick"))) }

  /**
   * Marks the next episode of a show the user is watching as watched just now. Only when the user says they watched it.
   *
   * @param show The show’s title, or part of it.
   * @return Which episode was marked.
   */
  @AppFunctionDeclaration(isDescribedByKDoc = true)
  suspend fun markNextEpisodeWatched(show: String): Answer = changing { s ->
    val it = named(s.getJSONArray("shows"), show, "show you’re watching")
    val season = it.getInt("season")
    val episode = it.getInt("episode")
    val what = "${it.getString("title")}, season $season episode $episode"
    if (Assistant.waiting(this, it.getString("id"), season, episode)) {
      Answer("$what is already marked. Open metareel to go on to the next one.")
    } else {
      Assistant.add(
        this,
        "markWatched",
        JSONObject().put("owner", s.getString("owner")).put("show", it.getString("id")).put("title", it.getString("title")).put("season", season).put("episode", episode),
      )
      Answer("Watched $what. It syncs when metareel next runs.")
    }
  }

  /**
   * Logs a film from the user’s watchlist as watched just now, without a rating. Only when the user says they watched it.
   *
   * @param film The film’s title, or part of it.
   * @return Which film was logged.
   */
  @AppFunctionDeclaration(isDescribedByKDoc = true)
  suspend fun logFilm(film: String): Answer = changing { s ->
    val it = named(s.getJSONArray("films"), film, "film on your watchlist")
    Assistant.add(this, "logFilm", JSONObject().put("owner", s.getString("owner")).put("id", it.getString("id")).put("title", it.getString("title")))
    Answer("Watched ${it.getString("title")}. It syncs when metareel next runs, and you can add stars there.")
  }

  /**
   * Finds films and shows by title, in metareel.
   *
   * @param text The title to look for.
   * @return The page with the results.
   */
  @AppFunctionDeclaration(isDescribedByKDoc = true)
  suspend fun searchTitles(text: String): OpenPage {
    if (text.isBlank()) throw AppFunctionInvalidArgumentException("Which film or show?")
    return OpenPage("Results for ${text.trim()}", page("search?q=${Uri.encode(text.trim())}"))
  }

  /**
   * Opens one of the user’s own lists of films and shows.
   *
   * @param list The list’s name, or part of it.
   * @return The list’s page.
   */
  @AppFunctionDeclaration(isDescribedByKDoc = true)
  suspend fun openList(list: String): OpenPage = reading {
    val found = named(it.getJSONArray("lists"), list, "list")
    OpenPage(found.getString("title"), page("list/${found.getString("id")}"))
  }

  private suspend fun <T> reading(answer: (JSONObject) -> T): T = withContext(Dispatchers.IO) {
    answer(Assistant.snapshot(this@BaseMetareelAppFunctionService) ?: throw AppFunctionDeniedException("Open metareel and sign in first."))
  }

  /** Like the ticks and logs Siri takes: only on an unlocked phone. */
  private suspend fun <T> changing(answer: (JSONObject) -> T): T {
    val lock = getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
    if (lock.isDeviceLocked) throw AppFunctionDeniedException("Unlock the phone first.")
    return reading(answer)
  }

  /** The one that has this name, else the only one whose title contains it. */
  private fun named(all: JSONArray, said: String, what: String): JSONObject {
    val text = said.trim()
    if (text.isEmpty()) throw AppFunctionInvalidArgumentException("Which one?")
    val items = (0 until all.length()).map { all.getJSONObject(it) }
    items.firstOrNull { it.getString("title").equals(text, ignoreCase = true) }?.let { return it }
    val some = items.filter { it.getString("title").contains(text, ignoreCase = true) }
    return when (some.size) {
      0 -> throw AppFunctionElementNotFoundException("No $what is called “$text”.")
      1 -> some.first()
      else -> throw AppFunctionInvalidArgumentException("Which one: ${some.take(5).joinToString(", ") { it.getString("title") }}?")
    }
  }

  /** An answer older than a day says from when it is. */
  private fun dated(s: JSONObject, text: String): String {
    val at = s.getLong("at")
    if (System.currentTimeMillis() - at < 24 * 60 * 60 * 1000L) return text
    return "As of ${DateFormat.getDateInstance(DateFormat.LONG).format(Date(at))}, when metareel last loaded: $text"
  }

  private fun page(path: String): PendingIntent =
    PendingIntent.getActivity(
      this,
      path.hashCode(),
      Intent(Intent.ACTION_VIEW, Uri.parse("metareel:///$path")).setPackage(packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
}

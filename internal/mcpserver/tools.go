package mcpserver

// registerTools adds every tool. Descriptions say when to reach for a tool;
// the input schemas (with enums) say how.
func (s *Server) registerTools() {
	kinds := []any{"movie", "tv"}
	chartCategories := []any{"movies", "tv_shows", "both"}

	addTool(s, "search_titles", "Search titles",
		"Find a movie or TV show by name, or resolve an external ID (IMDb, TMDB, Netflix, FlixPatrol slug, Letterboxd link) to metareel's TMDB reference. Start here whenever you have a title's name or a foreign ID and need its kind and tmdb_id for the other tools.",
		map[string][]any{"kind": kinds}, s.searchTitles)

	addTool(s, "get_title", "Get title details",
		"Everything known about one title by TMDB reference: metadata, chart stats and current chart positions, IMDb / Rotten Tomatoes ratings, where it streams, Netflix Top 10 totals, and on request its full ranking history, timeline, release dates, cast and crew, and rating / popularity history. Use include to pick only the sections you need; the default is a compact summary.",
		map[string][]any{"kind": kinds, "include": append(toAny(titleOverviewSections), toAny(titleExtraSections)...)}, s.getTitle)

	addTool(s, "get_top10", "Get Top 10 charts",
		"Today's (or a past day's) Top 10 charts: one country's charts for one or every streaming service, a service's titles ranked across every country, Netflix's official weekly Top 10, or Netflix's most popular list. Use for 'what is popular on X in Y right now'.",
		map[string][]any{"source": {"flixpatrol", "netflix_official", "netflix_most_popular"}, "category": chartCategories}, s.getTop10)

	addTool(s, "get_chart_movement", "Get chart movement",
		"What changed on the charts: climbers, fallers, debuts and exits on one chart (movers); titles rising in several countries at once (breakouts); a feed of charts stored since a time, for polling (changes); or what is trending on TMDB today (trending). Use for newsletters, alerts and 'what is breaking out'.",
		map[string][]any{"view": {"movers", "breakouts", "changes", "trending"}, "category": chartCategories}, s.getChartMovement)

	addTool(s, "get_digest", "Get digest of changes",
		"Everything that changed in a date window (default the last 7 days) in one call: per chart provider the top titles, new entries, biggest climbers, titles that left the charts and the longest-running ones (each compared with the window before); titles breaking out across countries; titles added to and removed from streaming services; and, for a country, episode premieres and finales and cinema openings in the window and the week after (plus live new / upcoming lists for up to 3 services on request). Every title carries its TMDB kind and id (for get_title), year and stored IMDb and Rotten Tomatoes scores. Start here for newsletters, weekly reports and 'what changed since X', then drill down with the other tools.",
		nil, s.getDigest)

	addTool(s, "get_leaderboard", "Get chart leaderboard",
		"Rank titles by Top 10 chart points over a day, week, month or custom range, across every country and service or filtered to some. Use for 'biggest titles this week / month' and period summaries.",
		map[string][]any{"period": {"day", "week", "month", "custom"}, "category": chartCategories, "kind": {"movie", "tv_show"}}, s.getLeaderboard)

	addTool(s, "get_chart_history", "Get chart history",
		"One chart (country, service, category) day by day over a range of up to 92 days, or the list of dates stored for it. Use to show how a chart evolved or to check what history exists; for one title's ranks use get_title with include=rankings.",
		map[string][]any{"category": {"movies", "tv_shows"}}, s.getChartHistory)

	addTool(s, "get_new_and_upcoming", "Get new and upcoming releases",
		"What is new or coming: titles just added to or announced for a streaming service in a country (live from JustWatch), upcoming episodes of charting shows, or films now in cinemas. Use for release roundups and 'what is new on X this week'.",
		map[string][]any{"view": {"new", "upcoming", "calendar", "in_cinemas"}, "kind": kinds}, s.getNewAndUpcoming)

	addTool(s, "get_availability_changes", "Get availability changes",
		"Titles added to or removed from streaming services (by country, service and monetization) since a time. Use for 'leaving soon / just arrived' digests and change alerts.",
		map[string][]any{"event": {"added", "removed"}, "monetization": {"flatrate", "free", "ads", "rent", "buy"}}, s.getAvailabilityChanges)

	addTool(s, "discover", "Discover titles and services",
		"Recommendations for one country: well-rated titles you can stream there that never charted (hidden_gems), titles charting abroad that are not streamable there yet (elsewhere), or which streaming services to subscribe to next (rotation).",
		map[string][]any{"mode": {"hidden_gems", "elsewhere", "rotation"}, "kind": kinds}, s.discover)

	addTool(s, "get_analytics", "Get analytics report",
		"Aggregate chart analytics, one report per call: chart decay, country similarity, release lag, ratings vs popularity, genres, originals vs licensed, release patterns, spread between countries, people, Netflix calibration and theatrical release windows. Use for trend analysis and data stories, not for single titles.",
		map[string][]any{"report": analyticsReports, "category": {"movies", "tv_shows"}, "kind": {"movie", "tv_show"}, "interval": {"week", "month"}}, s.getAnalytics)

	addTool(s, "get_person", "Get person",
		"An actor's or director's chart record (points, charting titles) and filmography by TMDB person ID, or find people by name. Use after get_title's credits, or to answer 'what has X been in'.",
		nil, s.getPerson)

	addTool(s, "list_countries", "List countries",
		"Every country with charts, as ISO code, FlixPatrol slug and name. Use to turn a country name into the code the other tools take.",
		nil, s.listCountries)

	addTool(s, "list_providers", "List chart providers",
		"The chart providers (streaming services and stores) with the countries they have charts in and their TMDB watch provider IDs; optionally every stored chart with its latest date. Use to find a service's slug or provider ID, or which charts exist.",
		nil, s.listProviders)

	addTool(s, "list_services", "List streaming services",
		"The streaming services JustWatch knows in one country, with the short names get_new_and_upcoming takes. Use before asking for new or upcoming titles on a service that is not a chart provider.",
		nil, s.listServices)
}

func toAny(list []string) []any {
	out := make([]any, len(list))
	for i, v := range list {
		out[i] = v
	}
	return out
}

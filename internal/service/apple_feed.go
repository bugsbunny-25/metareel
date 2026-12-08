package service

import (
	"context"
	"fmt"
	"log/slog"
	"sort"
	"strings"
	"time"
	"unicode"

	"github.com/bugsbunny-25/metareel/internal/client"
	"github.com/bugsbunny-25/metareel/internal/scraper/flixpatrol"
)

// Apple TV Store check: FlixPatrol's itunes chart is Apple's own top movies
// chart mapped onto FlixPatrol title pages, and that mapping is where its
// mistakes are. Apple's feed (client.ITunesRSS) has each row's Apple ID and
// release date, so for the current chart (the feed has no history) a row
// FlixPatrol linked to the wrong film is stored under a title of its own
// built from the feed (flixpatrol.FeedTitleSlug), matched to TMDB by Apple's
// name and year. Two mistakes are fixed:
//
//   - one FlixPatrol title for two films in the same chart (both Grinch
//     films -> the-grinch; Home Alone 2 -> home-alone): the occurrence that
//     fits the FlixPatrol title best keeps it, the others are split off;
//   - a row whose FlixPatrol title is a different film or edition than
//     Apple's: its known year (the TMDB match's, else the slug's) is more
//     than a year off Apple's release year.
//
// Ranks are never changed: the feed is read at another moment than
// FlixPatrol's chart, so its order differs a little and proves nothing.
// Everything here is best effort: when the feed can't be read or rows
// can't be lined up, FlixPatrol's chart is stored as it is.

// appleFeed is the part of client.ITunesRSS the scrape uses.
type appleFeed interface {
	TopMovies(ctx context.Context, country string, limit int) ([]client.ITunesMovie, error)
}

const (
	appleFeedLimit      = 25 // FlixPatrol's top 10 shifts a few places against the feed
	appleFeedRankWindow = 4  // max rank distance for lining a row up with the feed
	appleYearTolerance  = 1  // release years differ by region and festival dates
)

// feedFix is one chart row stored under a feed title instead of
// FlixPatrol's.
type feedFix struct {
	Rank           int
	FromSlug       string
	FromName       string
	Slug, Name     string // the feed title
	Year           int
	Reason         string // "repeated" | "year"
	FlixPatrolYear int    // for "year"
	FeedRank       int
	AppleID        string
}

// knownYears gives the year each FlixPatrol title is known to be (0 =
// unknown), keyed by slug.
type knownYears map[string]int

// alignAppleChart lines FlixPatrol's movie rows up with the feed and
// returns the rows with mislinked ones moved to feed titles, plus what
// changed. entries is not modified.
func alignAppleChart(entries []flixpatrol.Entry, feed []client.ITunesMovie, years knownYears) ([]flixpatrol.Entry, []feedFix) {
	out := append([]flixpatrol.Entry(nil), entries...)
	if len(entries) == 0 || len(feed) == 0 {
		return out, nil
	}

	// Line rows up one to one: name fits (every word of FlixPatrol's name
	// in Apple's) and ranks within the window; closest rank first, then
	// the tighter name fit.
	type pair struct {
		row, feed int
		dist      int
		fit       float64
	}
	var pairs []pair
	for i, e := range entries {
		fpWords := nameWords(e.Name)
		for j, m := range feed {
			d := absInt(e.Rank - m.Rank)
			if d > appleFeedRankWindow {
				continue
			}
			if fit := wordFit(fpWords, nameWords(m.Name)); fit > 0 {
				pairs = append(pairs, pair{i, j, d, fit})
			}
		}
	}
	sort.SliceStable(pairs, func(a, b int) bool {
		if pairs[a].dist != pairs[b].dist {
			return pairs[a].dist < pairs[b].dist
		}
		if pairs[a].fit != pairs[b].fit {
			return pairs[a].fit > pairs[b].fit
		}
		return entries[pairs[a].row].Rank < entries[pairs[b].row].Rank
	})
	match := make([]int, len(entries))
	fit := make([]float64, len(entries))
	for i := range match {
		match[i] = -1
	}
	feedUsed := make([]bool, len(feed))
	for _, p := range pairs {
		if match[p.row] >= 0 || feedUsed[p.feed] {
			continue
		}
		match[p.row], fit[p.row], feedUsed[p.feed] = p.feed, p.fit, true
	}

	split := make([]string, len(entries)) // reason, "" = keep
	yearOff := func(i int) bool {
		if match[i] < 0 {
			return false
		}
		fy, ay := years[entries[i].Slug], feed[match[i]].Year()
		return fy > 0 && ay > 0 && absInt(fy-ay) > appleYearTolerance
	}
	for i := range entries {
		if yearOff(i) {
			split[i] = "year"
		}
	}

	// A FlixPatrol title on several rows: keep it on the lined-up row that
	// fits it best (year agrees, then name fit, then rank); split the
	// other lined-up rows unless Apple lists the same film again (same
	// name and year: another edition), which stays as FlixPatrol has it.
	bySlug := map[string][]int{}
	for i, e := range entries {
		bySlug[e.Slug] = append(bySlug[e.Slug], i)
	}
	for _, rows := range bySlug {
		var lined []int
		for _, i := range rows {
			if match[i] >= 0 && split[i] == "" {
				lined = append(lined, i)
			}
		}
		if len(rows) < 2 || len(lined) < 2 {
			continue
		}
		sort.SliceStable(lined, func(a, b int) bool {
			ia, ib := lined[a], lined[b]
			ya, yb := yearAgrees(years[entries[ia].Slug], feed[match[ia]].Year()), yearAgrees(years[entries[ib].Slug], feed[match[ib]].Year())
			if ya != yb {
				return ya
			}
			if fit[ia] != fit[ib] {
				return fit[ia] > fit[ib]
			}
			return entries[ia].Rank < entries[ib].Rank
		})
		keep := feed[match[lined[0]]]
		for _, i := range lined[1:] {
			m := feed[match[i]]
			if sameFilm(keep, m) {
				continue
			}
			split[i] = "repeated"
		}
	}

	var fixes []feedFix
	for i, reason := range split {
		if reason == "" {
			continue
		}
		m := feed[match[i]]
		slug := flixpatrol.FeedTitleSlug(m.AppleID, m.Year())
		if slug == "" {
			continue
		}
		e := entries[i]
		fixes = append(fixes, feedFix{
			Rank: e.Rank, FromSlug: e.Slug, FromName: e.Name, Slug: slug, Name: m.Name, Year: m.Year(),
			Reason: reason, FlixPatrolYear: years[e.Slug], FeedRank: m.Rank, AppleID: m.AppleID,
		})
		out[i] = flixpatrol.Entry{Rank: e.Rank, Name: m.Name, Slug: slug, TitleKind: flixpatrol.TitleKindMovie}
	}
	return out, fixes
}

func (f feedFix) describe() string {
	what := fmt.Sprintf("%q (%d)", f.Name, f.Year)
	if f.Year == 0 {
		what = fmt.Sprintf("%q", f.Name)
	}
	switch f.Reason {
	case "year":
		return fmt.Sprintf("#%d %q is FlixPatrol's %s title (%d), but Apple's #%d is %s: stored as Apple's film", f.Rank, f.FromName, f.FromSlug, f.FlixPatrolYear, f.FeedRank, what)
	default:
		return fmt.Sprintf("#%d %q repeats FlixPatrol's %s title; Apple's #%d is %s: stored as Apple's film", f.Rank, f.FromName, f.FromSlug, f.FeedRank, what)
	}
}

// checkAppleFeed reads the feed and aligns the current movie chart with
// it. It never fails: any problem is logged and FlixPatrol's rows come back
// unchanged. country: ISO 3166-1 alpha-2.
func (j *FlixPatrolJob) checkAppleFeed(ctx context.Context, country string, entries []flixpatrol.Entry, opts FlixPatrolRunOptions, label string) (out []flixpatrol.Entry, fixes []feedFix) {
	out = entries
	if j.appleFeed == nil || len(entries) == 0 {
		return entries, nil
	}
	defer func() {
		if r := recover(); r != nil {
			j.log.Error("apple feed check panicked", slog.String("country", country), slog.Any("panic", r))
			opts.runLog("warn", "%s: Apple feed check failed; FlixPatrol's chart kept as is", label)
			out, fixes = entries, nil
		}
	}()
	timeout := j.appleFeedTimeout
	if timeout <= 0 {
		timeout = 20 * time.Second
	}
	cctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	feed, err := j.appleFeed.TopMovies(cctx, country, appleFeedLimit)
	if err != nil {
		if ctx.Err() == nil { // the scrape itself is not being stopped
			opts.runLog("warn", "%s: Apple feed check skipped (%s); FlixPatrol's chart kept as is", label, truncateErr(err, 200))
		}
		return entries, nil
	}
	if len(feed) == 0 {
		opts.runLog("warn", "%s: Apple's feed has no movies for %s; FlixPatrol's chart kept as is", label, country)
		return entries, nil
	}
	years := knownYears{}
	for _, e := range entries {
		if _, ok := years[e.Slug]; ok {
			continue
		}
		y := flixpatrol.YearFromSlug(e.Slug)
		if t, err := j.repo.GetTitleBySlug(ctx, e.Slug); err == nil && t != nil && t.MatchedYear.Valid && t.MatchedYear.Int64 > 0 {
			y = int(t.MatchedYear.Int64)
		}
		years[e.Slug] = y
	}
	out, fixes = alignAppleChart(entries, feed, years)
	for _, f := range fixes {
		opts.runLog("info", "%s: %s", label, f.describe())
	}
	return out, fixes
}

// nameWords are a title's words for comparing names: lower case, accents
// and punctuation dropped, "&" as "and", possessive 's joined ("Seuss'").
func nameWords(name string) []string {
	name = strings.ToLower(strings.ReplaceAll(name, "&", " and "))
	var b strings.Builder
	for _, r := range name {
		switch {
		case r == '\'' || r == '’':
			// "Dr. Seuss'" and "Elf's" compare without the apostrophe
		case unicode.IsLetter(r) || unicode.IsDigit(r):
			b.WriteRune(foldAccent(r))
		default:
			b.WriteRune(' ')
		}
	}
	return strings.Fields(b.String())
}

// wordFit is how well FlixPatrol's name fits Apple's: 0 unless every word
// of fp is in apple, else the share of Apple's words it covers (1 = same
// words).
func wordFit(fp, apple []string) float64 {
	if len(fp) == 0 || len(apple) == 0 {
		return 0
	}
	have := map[string]int{}
	for _, w := range apple {
		have[w]++
	}
	for _, w := range fp {
		if have[w] == 0 {
			return 0
		}
		have[w]--
	}
	return float64(len(fp)) / float64(len(apple))
}

func yearAgrees(known, apple int) bool {
	return known > 0 && apple > 0 && absInt(known-apple) <= appleYearTolerance
}

// sameFilm: two feed rows with the same name and year (Apple lists some
// films twice, e.g. as separate editions).
func sameFilm(a, b client.ITunesMovie) bool {
	return strings.Join(nameWords(a.Name), " ") == strings.Join(nameWords(b.Name), " ") && a.Year() == b.Year()
}

func foldAccent(r rune) rune {
	switch r {
	case 'à', 'á', 'â', 'ã', 'ä', 'å':
		return 'a'
	case 'ç':
		return 'c'
	case 'è', 'é', 'ê', 'ë':
		return 'e'
	case 'ì', 'í', 'î', 'ï':
		return 'i'
	case 'ñ':
		return 'n'
	case 'ò', 'ó', 'ô', 'õ', 'ö':
		return 'o'
	case 'ù', 'ú', 'û', 'ü':
		return 'u'
	}
	return r
}

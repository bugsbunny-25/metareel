//go:build race

package service

// raceEnabled: the race detector slows the pure-Go SQLite driver about
// twentyfold, so timing tests shrink their fixtures under it.
const raceEnabled = true

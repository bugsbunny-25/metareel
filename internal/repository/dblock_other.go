//go:build !unix

package repository

import "os"

// flock is a no-op where flock(2) isn't available: there a restore can't tell
// whether the server is running, so stop it first.
func flock(*os.File, bool) error { return nil }

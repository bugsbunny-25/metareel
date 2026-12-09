package router

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

// Readers may add cinemas and change only the ones they added; admins (by
// role, or through the admin API) may change any.
func TestVenueOwnership(t *testing.T) {
	a := newTrackingEnv(t)
	alice, bob, root := a.login(t, "alice"), a.login(t, "bob"), a.login(t, "root")

	type venueOut struct {
		Venue struct {
			ID      int64 `json:"id"`
			CanEdit bool  `json:"can_edit"`
		} `json:"venue"`
	}
	create := func(path string, headers map[string]string) venueOut {
		t.Helper()
		rec := a.do(http.MethodPost, path, `{"name":"Rex","city":"Berlin","country":"DE","latitude":52.5,"longitude":13.4}`, headers)
		if rec.Code != http.StatusCreated {
			t.Fatalf("create venue via %s: %d %s", path, rec.Code, rec.Body)
		}
		var out venueOut
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return out
	}
	get := func(id string, headers map[string]string) venueOut {
		t.Helper()
		rec := a.do(http.MethodGet, "/api/v1/me/venues/"+id, "", headers)
		if rec.Code != http.StatusOK {
			t.Fatalf("get venue: %d %s", rec.Code, rec.Body)
		}
		var out venueOut
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return out
	}

	mine := create("/api/v1/me/venues", alice)
	if !mine.Venue.CanEdit {
		t.Errorf("creator's can_edit = false")
	}
	id := itoa(mine.Venue.ID)
	if get(id, bob).Venue.CanEdit {
		t.Errorf("another reader's can_edit = true")
	}
	if !get(id, root).Venue.CanEdit {
		t.Errorf("admin's can_edit = false")
	}
	if rec := a.do(http.MethodGet, "/api/v1/me/venues?q=rex", "", bob); !strings.Contains(rec.Body.String(), `"can_edit":false`) {
		t.Errorf("list for another reader: %s", rec.Body)
	}
	if rec := a.do(http.MethodGet, "/api/v1/me/venues/nearby?lat=52.5&lon=13.4", "", alice); !strings.Contains(rec.Body.String(), `"can_edit":true`) {
		t.Errorf("nearby for the creator: %s", rec.Body)
	}

	// Someone else's cinema: every change is refused with 403.
	refused := []struct{ method, path, body string }{
		{http.MethodPut, "/api/v1/me/venues/" + id, `{"name":"Rex 2"}`},
		{http.MethodDelete, "/api/v1/me/venues/" + id, ""},
		{http.MethodPost, "/api/v1/me/venues/" + id + "/screens", `{"name":"1"}`},
		{http.MethodPost, "/api/v1/me/venues/" + id + "/aliases", `{"name":"Old Rex"}`},
	}
	for _, r := range refused {
		rec := a.do(r.method, r.path, r.body, bob)
		if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), "added this cinema") {
			t.Errorf("%s %s by another reader: %d %s, want 403", r.method, r.path, rec.Code, rec.Body)
		}
	}
	// A missing venue is still 404, not 403.
	if rec := a.do(http.MethodPut, "/api/v1/me/venues/999999", `{"name":"X"}`, bob); rec.Code != http.StatusNotFound {
		t.Errorf("update a missing venue: %d, want 404", rec.Code)
	}

	// The creator can change it, screens included.
	rec := a.do(http.MethodPost, "/api/v1/me/venues/"+id+"/screens", `{"name":"Saal 1"}`, alice)
	if rec.Code != http.StatusCreated {
		t.Fatalf("creator adds a screen: %d %s", rec.Code, rec.Body)
	}
	var screen struct {
		ID int64 `json:"id"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &screen)
	sid := itoa(screen.ID)
	for _, r := range []struct{ method, path, body string }{
		{http.MethodPut, "/api/v1/me/venues/" + id + "/screens/" + sid, `{"name":"Saal 2"}`},
		{http.MethodDelete, "/api/v1/me/venues/" + id + "/screens/" + sid, ""},
	} {
		if rec := a.do(r.method, r.path, r.body, bob); rec.Code != http.StatusForbidden {
			t.Errorf("%s screen by another reader: %d, want 403", r.method, rec.Code)
		}
	}
	if rec := a.do(http.MethodPut, "/api/v1/me/venues/"+id, `{"name":"Rex Kino"}`, alice); rec.Code != http.StatusOK {
		t.Errorf("creator updates: %d %s", rec.Code, rec.Body)
	}

	// An admin may change anyone's, through /me or the admin API.
	if rec := a.do(http.MethodPut, "/api/v1/me/venues/"+id, `{"name":"Rex am Ring"}`, root); rec.Code != http.StatusOK {
		t.Errorf("admin updates via /me: %d %s", rec.Code, rec.Body)
	}
	if rec := a.do(http.MethodPut, "/api/v1/admin/venues/"+id, `{"name":"Rex"}`, nil); rec.Code != http.StatusOK {
		t.Errorf("admin API updates: %d %s", rec.Code, rec.Body)
	}

	// One added without an owner (the admin API with login off, or an
	// import) is admin-only.
	unowned := create("/api/v1/admin/venues", nil)
	uid := itoa(unowned.Venue.ID)
	if get(uid, alice).Venue.CanEdit {
		t.Errorf("unowned venue: reader can_edit = true")
	}
	if rec := a.do(http.MethodDelete, "/api/v1/me/venues/"+uid, "", alice); rec.Code != http.StatusForbidden {
		t.Errorf("reader deletes an unowned venue: %d, want 403", rec.Code)
	}
	if rec := a.do(http.MethodDelete, "/api/v1/me/venues/"+uid, "", root); rec.Code != http.StatusNoContent {
		t.Errorf("admin deletes an unowned venue: %d %s", rec.Code, rec.Body)
	}

	// The creator can delete their own unused cinema.
	if rec := a.do(http.MethodDelete, "/api/v1/me/venues/"+id, "", alice); rec.Code != http.StatusNoContent {
		t.Errorf("creator deletes: %d %s", rec.Code, rec.Body)
	}
}

package handler

import (
	"database/sql"
	"errors"
	"io"
	"math"
	"net/http"
	"strconv"
	"strings"

	"github.com/labstack/echo/v5"

	"github.com/bugsbunny-25/metareel/internal/repository"
	"github.com/bugsbunny-25/metareel/internal/service"
)

// ListTrackingFormats: GET /api/v1/me/formats
// The premium formats a watch can carry. Retired ones are left out here;
// the admin list shows them.
func (h *Handler) ListTrackingFormats(c *echo.Context) error {
	out, err := h.Tracking.ListFormats(c.Request().Context(), true)
	return h.writeTracking(c, http.StatusOK, out, err)
}

// ListVenues: GET /api/v1/me/venues?q=&country=&include_closed=&limit=&offset=
func (h *Handler) ListVenues(c *echo.Context) error {
	limit, err := optionalInt(c.QueryParam("limit"), "limit")
	if err != nil {
		return badRequest(c, err)
	}
	offset, err := optionalInt(c.QueryParam("offset"), "offset")
	if err != nil {
		return badRequest(c, err)
	}
	out, err := h.Tracking.ListVenues(c.Request().Context(), venueEditor(c), c.QueryParam("q"), c.QueryParam("country"),
		isTrue(c.QueryParam("include_closed")), limit, offset)
	return h.writeTracking(c, http.StatusOK, out, err)
}

// NearbyVenues: GET /api/v1/me/venues/nearby?lat=&lon=&radius_km=&limit=&include_closed=
// Cinemas near the caller's position, nearest first. The position is not
// stored, and the request logger redacts lat/lon (see RequestLogger).
func (h *Handler) NearbyVenues(c *echo.Context) error {
	lat, err := requiredFloat(c.QueryParam("lat"), "lat")
	if err != nil {
		return badRequest(c, err)
	}
	lon, err := requiredFloat(c.QueryParam("lon"), "lon")
	if err != nil {
		return badRequest(c, err)
	}
	var radius float64
	if v := c.QueryParam("radius_km"); strings.TrimSpace(v) != "" {
		if radius, err = requiredFloat(v, "radius_km"); err != nil {
			return badRequest(c, err)
		}
	}
	limit, err := optionalInt(c.QueryParam("limit"), "limit")
	if err != nil {
		return badRequest(c, err)
	}
	out, err := h.Tracking.NearbyVenues(c.Request().Context(), venueEditor(c), lat, lon, radius, limit,
		isTrue(c.QueryParam("include_closed")))
	return h.writeTracking(c, http.StatusOK, out, err)
}

// venueEditor is the caller as far as venue changes go: the signed-in user,
// allowed to change any venue with the admin role or through the admin API
// (which AdminAuth guards; with AUTH_REQUIRE_ADMIN_LOGIN=false it is open).
func venueEditor(c *echo.Context) service.VenueEditor {
	p, _ := PrincipalFrom(c)
	ed := service.VenueEditor{Admin: isAdminAPI(c)}
	if p.Kind == service.PrincipalUser {
		ed.UserID = p.ID
		ed.Admin = ed.Admin || p.Role == service.RoleAdmin
	}
	return ed
}

// requiredFloat parses a finite decimal query value.
func requiredFloat(v, name string) (float64, error) {
	f, err := strconv.ParseFloat(strings.TrimSpace(v), 64)
	if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
		return 0, errors.New(name + " must be a number")
	}
	return f, nil
}

// GetVenue: GET /api/v1/me/venues/{id}
func (h *Handler) GetVenue(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "venue id")
	if err != nil {
		return badRequest(c, err)
	}
	out, err := h.Tracking.GetVenue(c.Request().Context(), venueEditor(c), id)
	return h.writeTracking(c, http.StatusOK, out, err)
}

// CreateVenue: POST /api/v1/me/venues
func (h *Handler) CreateVenue(c *echo.Context) error {
	var req service.VenueInput
	if err := c.Bind(&req); err != nil {
		return c.JSON(http.StatusBadRequest, map[string]any{"error": "invalid JSON body"})
	}
	out, err := h.Tracking.CreateVenue(c.Request().Context(), venueEditor(c), req)
	return h.writeTracking(c, http.StatusCreated, out, err)
}

// UpdateVenue: PUT /api/v1/me/venues/{id}
func (h *Handler) UpdateVenue(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "venue id")
	if err != nil {
		return badRequest(c, err)
	}
	var req service.VenueInput
	if err := c.Bind(&req); err != nil {
		return c.JSON(http.StatusBadRequest, map[string]any{"error": "invalid JSON body"})
	}
	out, err := h.Tracking.UpdateVenue(c.Request().Context(), venueEditor(c), id, req)
	return h.writeTracking(c, http.StatusOK, out, err)
}

// DeleteVenue: DELETE /api/v1/me/venues/{id}. A venue watches point at is
// refused with 409; close it instead.
func (h *Handler) DeleteVenue(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "venue id")
	if err != nil {
		return badRequest(c, err)
	}
	if err := h.Tracking.DeleteVenue(c.Request().Context(), venueEditor(c), id); err != nil {
		return h.writeTracking(c, http.StatusOK, nil, err)
	}
	return c.NoContent(http.StatusNoContent)
}

// MergeVenue: POST /api/v1/admin/venues/{id}/merge {"into": 12}
func (h *Handler) MergeVenue(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "venue id")
	if err != nil {
		return badRequest(c, err)
	}
	var in struct {
		Into int64 `json:"into"`
	}
	if err := c.Bind(&in); err != nil {
		return badRequest(c, errors.New("invalid JSON body"))
	}
	out, err := h.Tracking.MergeVenues(c.Request().Context(), id, in.Into)
	return h.writeTracking(c, http.StatusOK, out, err)
}

type venueAliasRequest struct {
	Name     string  `json:"name"`
	FromDate *string `json:"from_date"`
	ToDate   *string `json:"to_date"`
}

// AddVenueAlias: POST /api/v1/me/venues/{id}/aliases
func (h *Handler) AddVenueAlias(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "venue id")
	if err != nil {
		return badRequest(c, err)
	}
	var req venueAliasRequest
	if err := c.Bind(&req); err != nil {
		return c.JSON(http.StatusBadRequest, map[string]any{"error": "invalid JSON body"})
	}
	out, err := h.Tracking.AddVenueAlias(c.Request().Context(), venueEditor(c), id, req.Name, req.FromDate, req.ToDate)
	return h.writeTracking(c, http.StatusCreated, out, err)
}

// DeleteVenueAlias: DELETE /api/v1/me/venues/{id}/aliases/{alias_id}
func (h *Handler) DeleteVenueAlias(c *echo.Context) error {
	venueID, err := parseID(c.Param("id"), "venue id")
	if err != nil {
		return badRequest(c, err)
	}
	aliasID, err := parseID(c.Param("alias_id"), "alias id")
	if err != nil {
		return badRequest(c, err)
	}
	if err := h.Tracking.DeleteVenueAlias(c.Request().Context(), venueEditor(c), venueID, aliasID); err != nil {
		return h.writeTracking(c, http.StatusOK, nil, err)
	}
	return c.NoContent(http.StatusNoContent)
}

// CreateScreen: POST /api/v1/me/venues/{id}/screens
func (h *Handler) CreateScreen(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "venue id")
	if err != nil {
		return badRequest(c, err)
	}
	var req service.ScreenInput
	if err := c.Bind(&req); err != nil {
		return c.JSON(http.StatusBadRequest, map[string]any{"error": "invalid JSON body"})
	}
	out, err := h.Tracking.CreateScreen(c.Request().Context(), venueEditor(c), id, req)
	return h.writeTracking(c, http.StatusCreated, out, err)
}

// UpdateScreen: PUT /api/v1/me/venues/{id}/screens/{screen_id}
func (h *Handler) UpdateScreen(c *echo.Context) error {
	venueID, screenID, err := venueAndScreen(c)
	if err != nil {
		return badRequest(c, err)
	}
	var req service.ScreenInput
	if err := c.Bind(&req); err != nil {
		return c.JSON(http.StatusBadRequest, map[string]any{"error": "invalid JSON body"})
	}
	out, err := h.Tracking.UpdateScreen(c.Request().Context(), venueEditor(c), venueID, screenID, req)
	return h.writeTracking(c, http.StatusOK, out, err)
}

// DeleteScreen: DELETE /api/v1/me/venues/{id}/screens/{screen_id}
func (h *Handler) DeleteScreen(c *echo.Context) error {
	venueID, screenID, err := venueAndScreen(c)
	if err != nil {
		return badRequest(c, err)
	}
	if err := h.Tracking.DeleteScreen(c.Request().Context(), venueEditor(c), venueID, screenID); err != nil {
		return h.writeTracking(c, http.StatusOK, nil, err)
	}
	return c.NoContent(http.StatusNoContent)
}

func venueAndScreen(c *echo.Context) (int64, int64, error) {
	venueID, err := parseID(c.Param("id"), "venue id")
	if err != nil {
		return 0, 0, err
	}
	screenID, err := parseID(c.Param("screen_id"), "screen id")
	if err != nil {
		return 0, 0, err
	}
	return venueID, screenID, nil
}

// ListWatchFormatsAdmin: GET /api/v1/admin/watch-formats
// Shows retired formats too, which the user-facing list leaves out.
func (h *Handler) ListWatchFormatsAdmin(c *echo.Context) error {
	out, err := h.Tracking.ListFormats(c.Request().Context(), false)
	if err == nil {
		if formats, ok := out["formats"].([]repository.WatchFormat); ok {
			for i := range formats {
				formats[i] = adminLogoURL(formats[i])
			}
		}
	}
	return writeData(c, out, err)
}

// CreateWatchFormat: POST /api/v1/admin/watch-formats
func (h *Handler) CreateWatchFormat(c *echo.Context) error {
	var req service.FormatInput
	if err := c.Bind(&req); err != nil {
		return c.JSON(http.StatusBadRequest, map[string]any{"error": "invalid JSON body"})
	}
	out, err := h.Tracking.CreateFormat(c.Request().Context(), req)
	if err != nil {
		return writeData(c, nil, err)
	}
	return c.JSON(http.StatusCreated, adminLogoURL(out))
}

// UpdateWatchFormat: PATCH /api/v1/admin/watch-formats/{id}
// A format is retired by setting active to false, never deleted: watches
// reference it for good.
func (h *Handler) UpdateWatchFormat(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "format id")
	if err != nil {
		return badRequest(c, err)
	}
	var req service.FormatInput
	if err := c.Bind(&req); err != nil {
		return c.JSON(http.StatusBadRequest, map[string]any{"error": "invalid JSON body"})
	}
	out, err := h.Tracking.UpdateFormat(c.Request().Context(), id, req)
	return writeData(c, adminLogoURL(out), err)
}

// PutWatchFormatLogo: PUT /api/v1/admin/watch-formats/{id}/logo
// The body is the image itself (PNG, JPEG, WebP, GIF or SVG, at most 512 KB);
// its type is worked out from the bytes, not the Content-Type header.
func (h *Handler) PutWatchFormatLogo(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "format id")
	if err != nil {
		return badRequest(c, err)
	}
	data, err := io.ReadAll(io.LimitReader(c.Request().Body, service.MaxFormatLogoBytes+1))
	if err != nil {
		return c.JSON(http.StatusBadRequest, map[string]any{"error": "couldn't read the upload"})
	}
	out, err := h.Tracking.SetFormatLogo(c.Request().Context(), id, data)
	return writeData(c, adminLogoURL(out), err)
}

// DeleteWatchFormatLogo: DELETE /api/v1/admin/watch-formats/{id}/logo
func (h *Handler) DeleteWatchFormatLogo(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "format id")
	if err != nil {
		return badRequest(c, err)
	}
	out, err := h.Tracking.ClearFormatLogo(c.Request().Context(), id)
	return writeData(c, adminLogoURL(out), err)
}

// GetFormatLogo: GET /api/v1/formats/{slug}/logo[?v=] (and the admin copy)
// Serves the image with a sandboxing CSP (an SVG opened directly can't run
// anything) and nosniff. With the current ?v= the URL is immutable, so it is
// cached for a year; without it, revalidated every time.
func (h *Handler) GetFormatLogo(c *echo.Context) error {
	logo, err := h.Tracking.FormatLogo(c.Request().Context(), c.Param("slug"))
	if errors.Is(err, sql.ErrNoRows) {
		return c.JSON(http.StatusNotFound, map[string]any{"error": "that format has no logo"})
	}
	if err != nil {
		return writeData(c, nil, err)
	}
	hd := c.Response().Header()
	hd.Set("X-Content-Type-Options", "nosniff")
	hd.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
	if v := c.QueryParam("v"); v != "" && v == logo.Version {
		hd.Set("Cache-Control", "private, max-age=31536000, immutable")
	} else {
		hd.Set("Cache-Control", "private, no-cache")
	}
	return c.Blob(http.StatusOK, logo.ContentType, logo.Data)
}

// adminLogoURL points a format's logo at the admin API's copy of the route,
// which the console can load without a user session.
func adminLogoURL(f repository.WatchFormat) repository.WatchFormat {
	f.LogoURL = strings.Replace(f.LogoURL, "/api/v1/formats/", "/api/v1/admin/formats/", 1)
	return f
}

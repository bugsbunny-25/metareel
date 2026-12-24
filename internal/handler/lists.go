package handler

import (
	"net/http"

	"github.com/labstack/echo/v5"

	"github.com/bugsbunny-25/metareel/internal/repository"
	"github.com/bugsbunny-25/metareel/internal/service"
)

// ListLists: GET /api/v1/me/lists?tmdb_kind=&tmdb_id=
// With a title, each list says whether it contains it.
func (h *Handler) ListLists(c *echo.Context) error {
	out, err := h.UserLists.All(c.Request().Context(), userID(c), c.QueryParam("tmdb_kind"), c.QueryParam("tmdb_id"))
	return h.writeTracking(c, http.StatusOK, out, err)
}

// CreateList: POST /api/v1/me/lists {"name", "note"?, "numbered"?, "titles"?}
func (h *Handler) CreateList(c *echo.Context) error {
	var req service.ListInput
	if err := c.Bind(&req); err != nil {
		return c.JSON(http.StatusBadRequest, map[string]any{"error": "invalid JSON body"})
	}
	out, err := h.UserLists.Create(c.Request().Context(), userID(c), req)
	return h.writeTracking(c, http.StatusCreated, out, err)
}

// GetList: GET /api/v1/me/lists/{id}
func (h *Handler) GetList(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "list id")
	if err != nil {
		return badRequest(c, err)
	}
	out, err := h.UserLists.Get(c.Request().Context(), userID(c), id)
	return h.writeTracking(c, http.StatusOK, out, err)
}

// UpdateList: PATCH /api/v1/me/lists/{id} {"name"?, "note"?, "numbered"?}
func (h *Handler) UpdateList(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "list id")
	if err != nil {
		return badRequest(c, err)
	}
	var req service.ListInput
	if err := c.Bind(&req); err != nil {
		return c.JSON(http.StatusBadRequest, map[string]any{"error": "invalid JSON body"})
	}
	out, err := h.UserLists.Update(c.Request().Context(), userID(c), id, req)
	return h.writeTracking(c, http.StatusOK, out, err)
}

// DeleteList: DELETE /api/v1/me/lists/{id}
func (h *Handler) DeleteList(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "list id")
	if err != nil {
		return badRequest(c, err)
	}
	if err := h.UserLists.Delete(c.Request().Context(), userID(c), id); err != nil {
		return h.writeTracking(c, http.StatusOK, nil, err)
	}
	return c.NoContent(http.StatusNoContent)
}

// AddListTitle: PUT /api/v1/me/lists/{id}/titles/{kind}/{tmdb_id} {"position"?}
func (h *Handler) AddListTitle(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "list id")
	if err != nil {
		return badRequest(c, err)
	}
	var req struct {
		Position int64 `json:"position"`
	}
	if c.Request().ContentLength != 0 {
		if err := c.Bind(&req); err != nil {
			return c.JSON(http.StatusBadRequest, map[string]any{"error": "invalid JSON body"})
		}
	}
	out, err := h.UserLists.AddTitle(c.Request().Context(), userID(c), id,
		repository.ListTitleRef{Kind: c.Param("kind"), ID: c.Param("tmdb_id")}, req.Position)
	return h.writeTracking(c, http.StatusOK, out, err)
}

// RemoveListTitle: DELETE /api/v1/me/lists/{id}/titles/{kind}/{tmdb_id}
func (h *Handler) RemoveListTitle(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "list id")
	if err != nil {
		return badRequest(c, err)
	}
	if err := h.UserLists.RemoveTitle(c.Request().Context(), userID(c), id,
		repository.ListTitleRef{Kind: c.Param("kind"), ID: c.Param("tmdb_id")}); err != nil {
		return h.writeTracking(c, http.StatusOK, nil, err)
	}
	return c.NoContent(http.StatusNoContent)
}

// ReorderList: PUT /api/v1/me/lists/{id}/order {"titles":[{"tmdb_kind","tmdb_id"}]}
func (h *Handler) ReorderList(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "list id")
	if err != nil {
		return badRequest(c, err)
	}
	var req struct {
		Titles []repository.ListTitleRef `json:"titles"`
	}
	if err := c.Bind(&req); err != nil {
		return c.JSON(http.StatusBadRequest, map[string]any{"error": "invalid JSON body"})
	}
	out, err := h.UserLists.Reorder(c.Request().Context(), userID(c), id, req.Titles)
	return h.writeTracking(c, http.StatusOK, out, err)
}

// WatchlistList: POST /api/v1/me/lists/{id}/watchlist
// Puts the list's titles you haven't started on the watchlist.
func (h *Handler) WatchlistList(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "list id")
	if err != nil {
		return badRequest(c, err)
	}
	out, err := h.UserLists.AddToWatchlist(c.Request().Context(), userID(c), id)
	return h.writeTracking(c, http.StatusOK, out, err)
}

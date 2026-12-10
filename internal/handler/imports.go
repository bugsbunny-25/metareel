package handler

import (
	"bytes"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/labstack/echo/v5"

	"github.com/bugsbunny-25/metareel/internal/service"
)

// UploadImport: POST /api/v1/me/imports?tz=&file_name=
// The body is the export zip itself (TV Time's GDPR data export or a Suite
// export); which one it is is worked out from the files inside. Answers 202:
// titles are matched to TMDB in the background, poll GET /imports/{id}.
func (h *Handler) UploadImport(c *echo.Context) error {
	body, size, done, err := spoolUpload(c.Request().Body, service.MaxImportUploadBytes)
	if err != nil {
		// Over the limit: our own check, http.MaxBytesReader, or (for a
		// chunked body, whose size isn't known up front) BodyLimit's reader.
		if _, ok := errors.AsType[*http.MaxBytesError](err); ok || errors.Is(err, errUploadTooLarge) ||
			errors.Is(err, echo.ErrStatusRequestEntityTooLarge) {
			return c.JSON(http.StatusRequestEntityTooLarge, map[string]any{"error": "the upload is too large"})
		}
		return c.JSON(http.StatusBadRequest, map[string]any{"error": "couldn't read the upload"})
	}
	defer done()
	out, err := h.Imports.Upload(c.Request().Context(), userID(c), c.QueryParam("file_name"), c.QueryParam("tz"), body, size)
	return h.writeTracking(c, http.StatusAccepted, out, err)
}

var errUploadTooLarge = errors.New("upload too large")

// importSpoolPattern names spooled uploads (os.CreateTemp pattern).
const importSpoolPattern = "metareel-import-*"

// staleImportSpoolAge is how old a spooled upload must be before
// RemoveStaleImportSpools deletes it: well past ImportUploadTimeout, the
// longest a live upload (in this or another process sharing TMPDIR) keeps
// its file, so only files left by a crash or kill are removed.
const staleImportSpoolAge = time.Hour

// RemoveStaleImportSpools deletes spooled import uploads in dir that a
// previous process left behind (killed before done ran). Run it at startup.
// Only regular files named like a spool and last written over
// staleImportSpoolAge ago are removed; it returns how many.
func RemoveStaleImportSpools(log *slog.Logger, dir string, now time.Time) int {
	entries, err := os.ReadDir(dir)
	if err != nil {
		log.Warn("listing the temp directory for stale import uploads failed", slog.String("dir", dir), slog.Any("err", err))
		return 0
	}
	prefix := strings.TrimSuffix(importSpoolPattern, "*")
	removed := 0
	for _, e := range entries {
		if !e.Type().IsRegular() || !strings.HasPrefix(e.Name(), prefix) {
			continue
		}
		info, err := e.Info()
		if err != nil || now.Sub(info.ModTime()) < staleImportSpoolAge {
			continue
		}
		if err := os.Remove(filepath.Join(dir, e.Name())); err != nil {
			log.Warn("removing a stale import upload failed", slog.String("file", e.Name()), slog.Any("err", err))
			continue
		}
		removed++
	}
	if removed > 0 {
		log.Info("removed stale import uploads", slog.String("dir", dir), slog.Int("files", removed))
	}
	return removed
}

// spoolUpload copies a request body of at most limit bytes to a temp file
// (in TMPDIR: the container points it at the data volume, as scratch has no
// /tmp), so a large export isn't held in memory while it is parsed. Where no
// temp file can be made it reads the body into memory instead. done closes
// and removes the file.
func spoolUpload(r io.Reader, limit int64) (body io.ReaderAt, size int64, done func(), err error) {
	f, err := os.CreateTemp("", importSpoolPattern)
	if err != nil {
		slog.Warn("import upload can't be spooled to a temp file; reading it into memory (check TMPDIR)",
			slog.String("dir", os.TempDir()), slog.Any("err", err))
		data, err := io.ReadAll(io.LimitReader(r, limit+1))
		if err != nil {
			return nil, 0, nil, err
		}
		if int64(len(data)) > limit {
			return nil, 0, nil, errUploadTooLarge
		}
		return bytes.NewReader(data), int64(len(data)), func() {}, nil
	}
	done = func() {
		_ = f.Close()
		_ = os.Remove(f.Name())
	}
	n, err := io.Copy(f, io.LimitReader(r, limit+1))
	if err == nil && n > limit {
		err = errUploadTooLarge
	}
	if err != nil {
		done()
		return nil, 0, nil, err
	}
	return f, n, done, nil
}

// ListImports: GET /api/v1/me/imports
func (h *Handler) ListImports(c *echo.Context) error {
	out, err := h.Imports.List(c.Request().Context(), userID(c))
	return h.writeTracking(c, http.StatusOK, out, err)
}

// GetImport: GET /api/v1/me/imports/{id}
func (h *Handler) GetImport(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "import id")
	if err != nil {
		return badRequest(c, err)
	}
	out, err := h.Imports.Get(c.Request().Context(), userID(c), id)
	return h.writeTracking(c, http.StatusOK, out, err)
}

// ListImportItems: GET /api/v1/me/imports/{id}/items?kind=&match=&limit=&offset=
func (h *Handler) ListImportItems(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "import id")
	if err != nil {
		return badRequest(c, err)
	}
	limit, err := optionalInt(c.QueryParam("limit"), "limit")
	if err != nil {
		return badRequest(c, err)
	}
	offset, err := optionalInt(c.QueryParam("offset"), "offset")
	if err != nil {
		return badRequest(c, err)
	}
	out, err := h.Imports.Items(c.Request().Context(), userID(c), id, service.ImportItemsInput{
		Kind: c.QueryParam("kind"), Match: c.QueryParam("match"), Limit: limit, Offset: offset,
	})
	return h.writeTracking(c, http.StatusOK, out, err)
}

// UpdateImportItem: PUT /api/v1/me/imports/{id}/items/{item_id}
// {"tmdb_id": "123"} matches the title by hand; {"skip": true|false}
// leaves it out of (or back in) the import.
func (h *Handler) UpdateImportItem(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "import id")
	if err != nil {
		return badRequest(c, err)
	}
	itemID, err := parseID(c.Param("item_id"), "item id")
	if err != nil {
		return badRequest(c, err)
	}
	var req service.ImportItemInput
	if err := c.Bind(&req); err != nil {
		return c.JSON(http.StatusBadRequest, map[string]any{"error": "invalid JSON body"})
	}
	out, err := h.Imports.SetItem(c.Request().Context(), userID(c), id, itemID, req)
	return h.writeTracking(c, http.StatusOK, out, err)
}

// CommitImport: POST /api/v1/me/imports/{id}/commit -- write a reviewed
// import (202; it runs in the background).
func (h *Handler) CommitImport(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "import id")
	if err != nil {
		return badRequest(c, err)
	}
	out, err := h.Imports.Commit(c.Request().Context(), userID(c), id)
	return h.writeTracking(c, http.StatusAccepted, out, err)
}

// RetryImport: POST /api/v1/me/imports/{id}/retry -- resume a failed import.
func (h *Handler) RetryImport(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "import id")
	if err != nil {
		return badRequest(c, err)
	}
	out, err := h.Imports.Retry(c.Request().Context(), userID(c), id)
	return h.writeTracking(c, http.StatusAccepted, out, err)
}

// UndoImport: POST /api/v1/me/imports/{id}/undo -- remove what an import
// wrote and put each title's state back.
func (h *Handler) UndoImport(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "import id")
	if err != nil {
		return badRequest(c, err)
	}
	out, err := h.Imports.Undo(c.Request().Context(), userID(c), id)
	return h.writeTracking(c, http.StatusOK, out, err)
}

// DeleteImport: DELETE /api/v1/me/imports/{id} -- forget an import. Watches
// it wrote are kept.
func (h *Handler) DeleteImport(c *echo.Context) error {
	id, err := parseID(c.Param("id"), "import id")
	if err != nil {
		return badRequest(c, err)
	}
	if err := h.Imports.Delete(c.Request().Context(), userID(c), id); err != nil {
		return h.writeTracking(c, http.StatusOK, nil, err)
	}
	return c.NoContent(http.StatusNoContent)
}

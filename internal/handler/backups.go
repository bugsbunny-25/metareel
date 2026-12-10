package handler

import (
	"errors"
	"io/fs"
	"net/http"

	"github.com/labstack/echo/v5"
)

// ListBackups lists the backup archives in BACKUP_DIR, newest first. New ones
// are made by the backup.create job (POST /jobs/backup.create/run).
func (h *Handler) ListBackups(c *echo.Context) error {
	list, err := h.Backups.List()
	if err != nil {
		return InternalError(c, err)
	}
	return c.JSON(http.StatusOK, map[string]any{"dir": h.Backups.Dir(), "items": list})
}

// DownloadBackup streams one archive, to copy it off the server.
func (h *Handler) DownloadBackup(c *echo.Context) error {
	name := c.Param("name")
	f, err := h.Backups.Open(name)
	if errors.Is(err, fs.ErrNotExist) {
		return c.JSON(http.StatusNotFound, map[string]any{"error": "no such backup"})
	}
	if err != nil {
		return InternalError(c, err)
	}
	defer f.Close()
	hd := c.Response().Header()
	hd.Set("Content-Disposition", `attachment; filename="`+name+`"`)
	hd.Set("X-Content-Type-Options", "nosniff")
	hd.Set("Content-Type", "application/gzip") // ServeContent would sniff it
	if info, err := f.Stat(); err == nil {
		http.ServeContent(c.Response(), c.Request(), name, info.ModTime(), f)
		return nil
	}
	return c.Stream(http.StatusOK, "application/gzip", f)
}

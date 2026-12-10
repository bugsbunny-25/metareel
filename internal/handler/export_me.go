package handler

import (
	"bytes"
	"net/http"

	"github.com/labstack/echo/v5"

	"github.com/bugsbunny-25/metareel/internal/service"
)

// ExportMine downloads everything the caller entered (format=json, csv or
// letterboxd). Only the caller's own rows are read. On the /me group, so it is
// never cached (NoStore) and never gets an ETag.
func (h *Handler) ExportMine(c *echo.Context) error {
	format, err := service.ValidExportFormat(c.QueryParam("format"))
	if err != nil {
		return writeData(c, nil, err)
	}
	p, _ := PrincipalFrom(c)
	e, err := h.Export.Collect(c.Request().Context(), p.ID, p.Name)
	if err != nil {
		return InternalError(c, err)
	}
	// Built in memory first, so a failure is a 500 and not half a file.
	var buf bytes.Buffer
	if err := e.Write(&buf, format); err != nil {
		return InternalError(c, err)
	}
	hd := c.Response().Header()
	hd.Set("Content-Disposition", `attachment; filename="`+service.ExportFilename(e, format)+`"`)
	hd.Set("X-Content-Type-Options", "nosniff")
	return c.Blob(http.StatusOK, service.ExportContentType(format), buf.Bytes())
}

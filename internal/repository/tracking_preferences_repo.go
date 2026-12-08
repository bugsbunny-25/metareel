package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/bugsbunny-25/metareel/internal/repository/sqlc"
)

// UserPreferences returns a user's stored preferences JSON and when they were
// last saved; "{}" and "" when they never saved any.
func (r *TrackingRepository) UserPreferences(ctx context.Context, userID int64) (string, string, error) {
	row, err := r.q.GetUserPreferences(ctx, userID)
	if errors.Is(err, sql.ErrNoRows) {
		return "{}", "", nil
	}
	if err != nil {
		return "", "", fmt.Errorf("user preferences: %w", err)
	}
	return row.Data, row.UpdatedAt, nil
}

// SaveUserPreferences replaces a user's preferences JSON.
func (r *TrackingRepository) SaveUserPreferences(ctx context.Context, userID int64, data string) error {
	if err := r.q.SaveUserPreferences(ctx, sqlc.SaveUserPreferencesParams{UserID: userID, Data: data}); err != nil {
		return fmt.Errorf("save user preferences: %w", err)
	}
	return nil
}

// SaveUserPreferencesIf replaces a user's preferences JSON only while the
// stored JSON is still expected ("{}" also matches no row yet), so two
// writers can't overwrite each other. It reports whether it saved.
func (r *TrackingRepository) SaveUserPreferencesIf(ctx context.Context, userID int64, data, expected string) (bool, error) {
	if expected == "{}" {
		n, err := r.q.InsertUserPreferencesIfAbsent(ctx, sqlc.InsertUserPreferencesIfAbsentParams{UserID: userID, Data: data})
		if err != nil {
			return false, fmt.Errorf("save user preferences: %w", err)
		}
		if n == 1 {
			return true, nil
		}
	}
	n, err := r.q.UpdateUserPreferencesIfMatch(ctx, sqlc.UpdateUserPreferencesIfMatchParams{Data: data, UserID: userID, Expected: expected})
	if err != nil {
		return false, fmt.Errorf("save user preferences: %w", err)
	}
	return n == 1, nil
}

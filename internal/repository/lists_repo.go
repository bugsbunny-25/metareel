package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/bugsbunny-25/metareel/internal/repository/sqlc"
)

// ListsRepository stores the lists users make themselves. Construct it over
// the writer for writes and over the read-only pool for reads. Every method is
// scoped to one user; a list of someone else's is sql.ErrNoRows.
type ListsRepository struct {
	db *sql.DB
	q  *sqlc.Queries
}

func NewListsRepository(db *sql.DB) *ListsRepository {
	return &ListsRepository{db: db, q: sqlc.New(db)}
}

// UserList is a list without its titles.
type UserList struct {
	ID        int64
	Name      string
	Note      *string
	Numbered  bool
	CreatedAt string
	UpdatedAt string
}

func userListFrom(id int64, name string, note sql.NullString, numbered int64, created, updated string) UserList {
	return UserList{ID: id, Name: name, Note: nullStringPtr(note), Numbered: numbered != 0, CreatedAt: created, UpdatedAt: updated}
}

// UserListTitle is a title on a list, with what the user has seen of it. The
// tracking fields have the names they have on UserTitle.
type UserListTitle struct {
	ListID          int64    `json:"-"`
	Kind            string   `json:"tmdb_kind"`
	ID              string   `json:"tmdb_id"`
	Title           string   `json:"title,omitempty"`
	ReleaseDate     string   `json:"release_date,omitempty"`
	PosterPath      string   `json:"poster_path,omitempty"`
	Runtime         int      `json:"runtime,omitempty"`
	Genres          []string `json:"genres,omitempty"`
	ImdbRating      *float64 `json:"imdb_rating,omitempty"`
	Status          string   `json:"status"`
	Rating          *int64   `json:"rating,omitempty"`
	LastWatchedAt   *string  `json:"last_watched_at,omitempty"`
	WatchCount      int64    `json:"watch_count"`
	EpisodesWatched int64    `json:"episodes_watched"`
	// WatchedEpisodes and AiredEpisodes leave specials out; 0 for a film.
	WatchedEpisodes int64  `json:"watched_episodes"`
	AiredEpisodes   int64  `json:"aired_episodes"`
	Seen            bool   `json:"seen"` // set by the service
	AddedAt         string `json:"added_at"`
}

// ListTitleRef names a TMDB title.
type ListTitleRef struct {
	Kind string `json:"tmdb_kind"`
	ID   string `json:"tmdb_id"`
}

// Lists returns the user's lists, the one changed last first.
func (r *ListsRepository) Lists(ctx context.Context, userID int64) ([]UserList, error) {
	rows, err := r.q.ListUserLists(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("list user lists: %w", err)
	}
	out := make([]UserList, 0, len(rows))
	for _, l := range rows {
		out = append(out, userListFrom(l.ID, l.Name, l.Note, l.Numbered, l.CreatedAt, l.UpdatedAt))
	}
	return out, nil
}

// CountLists counts the user's lists.
func (r *ListsRepository) CountLists(ctx context.Context, userID int64) (int64, error) {
	return r.q.CountUserLists(ctx, userID)
}

// List returns one of the user's lists, or sql.ErrNoRows.
func (r *ListsRepository) List(ctx context.Context, userID, id int64) (UserList, error) {
	l, err := r.q.GetUserList(ctx, sqlc.GetUserListParams{ID: id, UserID: userID})
	if err != nil {
		return UserList{}, err
	}
	return userListFrom(l.ID, l.Name, l.Note, l.Numbered, l.CreatedAt, l.UpdatedAt), nil
}

// Titles returns the titles of one list, or of every list when listID is 0,
// in the user's order. today (YYYY-MM-DD) decides which episodes have aired.
func (r *ListsRepository) Titles(ctx context.Context, userID, listID int64, today string) ([]UserListTitle, error) {
	rows, err := r.q.ListUserListTitles(ctx, sqlc.ListUserListTitlesParams{UserID: userID, ListID: listID, Today: today})
	if err != nil {
		return nil, fmt.Errorf("list titles of lists: %w", err)
	}
	out := make([]UserListTitle, 0, len(rows))
	for _, t := range rows {
		out = append(out, UserListTitle{
			ListID: t.ListID, Kind: t.TmdbKind, ID: t.TmdbID, Title: t.Title, ReleaseDate: t.ReleaseDate, PosterPath: t.PosterPath,
			Runtime: int(t.Runtime), Genres: titleGenres(t.Genres), ImdbRating: nullFloatPtr(t.ImdbRating),
			Status: t.Status, Rating: nullInt64Ptr(t.Rating), LastWatchedAt: nullStringPtr(t.LastWatchedAt),
			WatchCount: t.WatchCount, EpisodesWatched: t.EpisodesWatched,
			WatchedEpisodes: t.WatchedEpisodes, AiredEpisodes: t.AiredEpisodes, AddedAt: t.AddedAt,
		})
	}
	return out, nil
}

// inTx runs fn in one transaction.
func (r *ListsRepository) inTx(ctx context.Context, fn func(q *sqlc.Queries) error) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	if err := fn(r.q.WithTx(tx)); err != nil {
		return err
	}
	return tx.Commit()
}

// Create stores a list with its first titles and returns its ID.
func (r *ListsRepository) Create(ctx context.Context, userID int64, l UserList, titles []ListTitleRef) (int64, error) {
	var id int64
	err := r.inTx(ctx, func(q *sqlc.Queries) error {
		var err error
		if id, err = q.CreateUserList(ctx, sqlc.CreateUserListParams{UserID: userID, Name: l.Name,
			Note: toNullString(l.Note), Numbered: boolInt(l.Numbered)}); err != nil {
			return fmt.Errorf("create list: %w", err)
		}
		for i, t := range titles {
			if _, err := q.AddUserListTitle(ctx, sqlc.AddUserListTitleParams{ListID: id, TmdbKind: t.Kind, TmdbID: t.ID,
				Position: int64(i + 1)}); err != nil {
				return fmt.Errorf("add %s/%s to list %d: %w", t.Kind, t.ID, id, err)
			}
		}
		return nil
	})
	return id, err
}

// Update renames a list or changes its note or numbering.
func (r *ListsRepository) Update(ctx context.Context, userID int64, l UserList) error {
	n, err := r.q.UpdateUserList(ctx, sqlc.UpdateUserListParams{ID: l.ID, UserID: userID, Name: l.Name,
		Note: toNullString(l.Note), Numbered: boolInt(l.Numbered)})
	if err != nil {
		return fmt.Errorf("update list %d: %w", l.ID, err)
	}
	if n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// Delete removes a list and its titles.
func (r *ListsRepository) Delete(ctx context.Context, userID, id int64) error {
	n, err := r.q.DeleteUserList(ctx, sqlc.DeleteUserListParams{ID: id, UserID: userID})
	if err != nil {
		return fmt.Errorf("delete list %d: %w", id, err)
	}
	if n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ErrListFull is returned when a list already holds the most titles it may.
var ErrListFull = errors.New("the list is full")

// AddTitle puts a title at position (1-based; 0 = the end) and moves the ones
// after it down. A title already on the list stays where it is.
func (r *ListsRepository) AddTitle(ctx context.Context, userID, listID int64, t ListTitleRef, position, maxTitles int64) error {
	return r.inTx(ctx, func(q *sqlc.Queries) error {
		// The owner check, inside the transaction that writes.
		if _, err := q.GetUserList(ctx, sqlc.GetUserListParams{ID: listID, UserID: userID}); err != nil {
			return err
		}
		has, err := q.HasUserListTitle(ctx, sqlc.HasUserListTitleParams{ListID: listID, TmdbKind: t.Kind, TmdbID: t.ID})
		if err != nil || has > 0 {
			return err
		}
		count, err := q.CountUserListTitles(ctx, listID)
		if err != nil {
			return err
		}
		if count >= maxTitles {
			return ErrListFull
		}
		next, err := q.NextUserListPosition(ctx, listID)
		if err != nil {
			return err
		}
		if position < 1 || position >= next {
			position = next
		} else if err := q.MakeRoomInUserList(ctx, sqlc.MakeRoomInUserListParams{ListID: listID, Position: position}); err != nil {
			return fmt.Errorf("make room in list %d: %w", listID, err)
		}
		if _, err := q.AddUserListTitle(ctx, sqlc.AddUserListTitleParams{ListID: listID, TmdbKind: t.Kind, TmdbID: t.ID, Position: position}); err != nil {
			return fmt.Errorf("add %s/%s to list %d: %w", t.Kind, t.ID, listID, err)
		}
		_, err = q.TouchUserList(ctx, sqlc.TouchUserListParams{ID: listID, UserID: userID})
		return err
	})
}

// RemoveTitle takes a title off a list. One that isn't on it is no error, so
// a repeated request is safe.
func (r *ListsRepository) RemoveTitle(ctx context.Context, userID, listID int64, t ListTitleRef) error {
	return r.inTx(ctx, func(q *sqlc.Queries) error {
		if _, err := q.GetUserList(ctx, sqlc.GetUserListParams{ID: listID, UserID: userID}); err != nil {
			return err
		}
		n, err := q.DeleteUserListTitle(ctx, sqlc.DeleteUserListTitleParams{ListID: listID, TmdbKind: t.Kind, TmdbID: t.ID})
		if err != nil {
			return fmt.Errorf("remove %s/%s from list %d: %w", t.Kind, t.ID, listID, err)
		}
		if n == 0 {
			return nil
		}
		// Close the gap: a position is then always the place the user sees.
		return renumberList(ctx, q, userID, listID, nil)
	})
}

// Reorder puts the given titles first, in that order; any the list has and
// the caller didn't name (added on another device meanwhile) keep their order
// after them, and names the list doesn't have are ignored.
func (r *ListsRepository) Reorder(ctx context.Context, userID, listID int64, order []ListTitleRef) error {
	return r.inTx(ctx, func(q *sqlc.Queries) error {
		if _, err := q.GetUserList(ctx, sqlc.GetUserListParams{ID: listID, UserID: userID}); err != nil {
			return err
		}
		return renumberList(ctx, q, userID, listID, order)
	})
}

func renumberList(ctx context.Context, q *sqlc.Queries, userID, listID int64, first []ListTitleRef) error {
	rows, err := q.ListUserListOrder(ctx, listID)
	if err != nil {
		return fmt.Errorf("read the order of list %d: %w", listID, err)
	}
	left := make(map[ListTitleRef]bool, len(rows))
	for _, t := range rows {
		left[ListTitleRef{Kind: t.TmdbKind, ID: t.TmdbID}] = true
	}
	order := make([]ListTitleRef, 0, len(rows))
	add := func(t ListTitleRef) {
		if left[t] {
			delete(left, t)
			order = append(order, t)
		}
	}
	for _, t := range first {
		add(t)
	}
	for _, t := range rows {
		add(ListTitleRef{Kind: t.TmdbKind, ID: t.TmdbID})
	}
	for i, t := range order {
		if err := q.SetUserListTitlePosition(ctx, sqlc.SetUserListTitlePositionParams{ListID: listID, TmdbKind: t.Kind, TmdbID: t.ID,
			Position: int64(i + 1)}); err != nil {
			return fmt.Errorf("order list %d: %w", listID, err)
		}
	}
	_, err = q.TouchUserList(ctx, sqlc.TouchUserListParams{ID: listID, UserID: userID})
	return err
}

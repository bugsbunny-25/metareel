package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/bugsbunny-25/metareel/internal/repository"
)

const (
	maxUserLists      = 200
	maxListTitles     = 1000
	maxListNameLength = 100
	maxListNoteLength = 1000
	listPosters       = 3
)

// ListService keeps the lists a user makes themselves: films and shows mixed,
// in the user's order, private to them. The watchlist is not one of them. How
// much of a list was seen is counted from the diary, never stored.
type ListService struct {
	write    *repository.ListsRepository
	read     *repository.ListsRepository
	tracking *TrackingService
}

func NewListService(write, read *repository.ListsRepository, tracking *TrackingService) *ListService {
	if read == nil {
		read = write
	}
	return &ListService{write: write, read: read, tracking: tracking}
}

// ListSummary is a list as the lists page shows it.
type ListSummary struct {
	ID       int64    `json:"id"`
	Name     string   `json:"name"`
	Note     *string  `json:"note,omitempty"`
	Numbered bool     `json:"numbered"`
	Titles   int      `json:"title_count"`
	Seen     int      `json:"seen_count"`
	Posters  []string `json:"posters"` // of the first titles that have one
	// Contains is set when the request named a title: whether it is here.
	Contains  *bool  `json:"contains,omitempty"`
	CreatedAt string `json:"created_at"`
	UpdatedAt string `json:"updated_at"`
}

// ListInput creates or changes a list; a nil field is left as it is.
type ListInput struct {
	Name     *string `json:"name"`
	Note     *string `json:"note"`
	Numbered *bool   `json:"numbered"`
	// Titles go on a new list, in this order; ignored when changing one.
	Titles []repository.ListTitleRef `json:"titles"`
}

// seenTitle reports whether the user has seen all there is of a title: a film
// watched once, or a show with nothing aired left. The clients' title state
// (app/src/lib/title-state.js) decides the same way.
func seenTitle(t repository.UserListTitle) bool {
	if t.Kind == "movie" {
		return t.WatchCount > 0 || t.Status == StatusCompleted
	}
	if t.AiredEpisodes > 0 && t.WatchedEpisodes > 0 {
		return t.WatchedEpisodes >= t.AiredEpisodes
	}
	return t.Status == StatusCompleted
}

func summarize(l repository.UserList, titles []repository.UserListTitle) ListSummary {
	out := ListSummary{ID: l.ID, Name: l.Name, Note: l.Note, Numbered: l.Numbered, Titles: len(titles),
		Posters: []string{}, CreatedAt: l.CreatedAt, UpdatedAt: l.UpdatedAt}
	for _, t := range titles {
		if seenTitle(t) {
			out.Seen++
		}
		if t.PosterPath != "" && len(out.Posters) < listPosters {
			out.Posters = append(out.Posters, t.PosterPath)
		}
	}
	return out
}

// All returns the user's lists, the one changed last first. With a kind and
// id each says whether it contains that title.
func (s *ListService) All(ctx context.Context, userID int64, kind, id string) (map[string]any, error) {
	asked := kind != "" || id != ""
	if asked {
		if err := ValidateRef(kind, id); err != nil {
			return nil, err
		}
	}
	lists, err := s.read.Lists(ctx, userID)
	if err != nil {
		return nil, err
	}
	titles, err := s.read.Titles(ctx, userID, 0, s.tracking.today())
	if err != nil {
		return nil, err
	}
	byList := map[int64][]repository.UserListTitle{}
	for _, t := range titles {
		byList[t.ListID] = append(byList[t.ListID], t)
	}
	out := make([]ListSummary, 0, len(lists))
	for _, l := range lists {
		sum := summarize(l, byList[l.ID])
		if asked {
			has := false
			for _, t := range byList[l.ID] {
				if t.Kind == kind && t.ID == id {
					has = true
					break
				}
			}
			sum.Contains = &has
		}
		out = append(out, sum)
	}
	return map[string]any{"lists": out}, nil
}

// Get returns a list with its titles in order.
func (s *ListService) Get(ctx context.Context, userID, id int64) (map[string]any, error) {
	return s.payload(ctx, s.read, userID, id)
}

func (s *ListService) payload(ctx context.Context, repo *repository.ListsRepository, userID, id int64) (map[string]any, error) {
	l, err := repo.List(ctx, userID, id)
	if err != nil {
		return nil, err
	}
	titles, err := repo.Titles(ctx, userID, id, s.tracking.today())
	if err != nil {
		return nil, err
	}
	for i := range titles {
		titles[i].Seen = seenTitle(titles[i])
	}
	return map[string]any{"list": summarize(l, titles), "titles": titles}, nil
}

// applyListInput validates in and merges it into l.
func applyListInput(l *repository.UserList, in ListInput) error {
	if in.Name != nil {
		l.Name = strings.Join(strings.Fields(*in.Name), " ")
	}
	if l.Name == "" {
		return &ValidationError{Message: "a list needs a name"}
	}
	if utf8.RuneCountInString(l.Name) > maxListNameLength {
		return &ValidationError{Message: fmt.Sprintf("a list's name can be at most %d characters", maxListNameLength)}
	}
	if in.Note != nil {
		l.Note = trimmedPtr(in.Note)
	}
	if l.Note != nil && utf8.RuneCountInString(*l.Note) > maxListNoteLength {
		return &ValidationError{Message: fmt.Sprintf("a list's note can be at most %d characters", maxListNoteLength)}
	}
	if in.Numbered != nil {
		l.Numbered = *in.Numbered
	}
	return nil
}

var errTooManyListTitles = &ValidationError{Message: fmt.Sprintf("a list can hold at most %d titles", maxListTitles)}

// Create makes a list, with its first titles when given.
func (s *ListService) Create(ctx context.Context, userID int64, in ListInput) (map[string]any, error) {
	l := repository.UserList{Numbered: true}
	if err := applyListInput(&l, in); err != nil {
		return nil, err
	}
	if len(in.Titles) > maxListTitles {
		return nil, errTooManyListTitles
	}
	n, err := s.write.CountLists(ctx, userID)
	if err != nil {
		return nil, err
	}
	if n >= maxUserLists {
		return nil, &ValidationError{Message: fmt.Sprintf("you can have at most %d lists", maxUserLists)}
	}
	for _, t := range in.Titles {
		// Caches the title, so the list has a name and poster to show, and
		// makes a wrong id a 404 before anything is stored.
		if _, err := s.tracking.titles.Resolve(ctx, t.Kind, t.ID); err != nil {
			return nil, err
		}
	}
	id, err := s.write.Create(ctx, userID, l, in.Titles)
	if err != nil {
		return nil, err
	}
	return s.payload(ctx, s.write, userID, id)
}

// Update changes a list's name, note or numbering.
func (s *ListService) Update(ctx context.Context, userID, id int64, in ListInput) (map[string]any, error) {
	l, err := s.write.List(ctx, userID, id)
	if err != nil {
		return nil, err
	}
	if err := applyListInput(&l, in); err != nil {
		return nil, err
	}
	if err := s.write.Update(ctx, userID, l); err != nil {
		return nil, err
	}
	return s.payload(ctx, s.write, userID, id)
}

// Delete removes a list. The diary and the watchlist are not touched.
func (s *ListService) Delete(ctx context.Context, userID, id int64) error {
	return s.write.Delete(ctx, userID, id)
}

// AddTitle puts a title on a list, at the end unless position says where. A
// title already there stays where it is.
func (s *ListService) AddTitle(ctx context.Context, userID, id int64, t repository.ListTitleRef, position int64) (map[string]any, error) {
	if position < 0 {
		return nil, &ValidationError{Message: "position must be 1 or more"}
	}
	if err := ValidateRef(t.Kind, t.ID); err != nil {
		return nil, err
	}
	// Someone else's list is a 404 before TMDB is asked about the title.
	if _, err := s.write.List(ctx, userID, id); err != nil {
		return nil, err
	}
	if _, err := s.tracking.titles.Resolve(ctx, t.Kind, t.ID); err != nil {
		return nil, err
	}
	if err := s.write.AddTitle(ctx, userID, id, t, position, maxListTitles); err != nil {
		if errors.Is(err, repository.ErrListFull) {
			return nil, errTooManyListTitles
		}
		return nil, err
	}
	return s.payload(ctx, s.write, userID, id)
}

// RemoveTitle takes a title off a list; one that isn't on it is no error.
func (s *ListService) RemoveTitle(ctx context.Context, userID, id int64, t repository.ListTitleRef) error {
	if err := ValidateRef(t.Kind, t.ID); err != nil {
		return err
	}
	return s.write.RemoveTitle(ctx, userID, id, t)
}

// Reorder puts the list in the given order (see ListsRepository.Reorder for
// titles named or left out by mistake).
func (s *ListService) Reorder(ctx context.Context, userID, id int64, order []repository.ListTitleRef) (map[string]any, error) {
	if len(order) == 0 {
		return nil, &ValidationError{Message: "titles is required"}
	}
	if len(order) > maxListTitles {
		return nil, errTooManyListTitles
	}
	if err := s.write.Reorder(ctx, userID, id, order); err != nil {
		return nil, err
	}
	return s.payload(ctx, s.write, userID, id)
}

// AddToWatchlist puts every title of a list the user hasn't started, and
// hasn't said anything else about, on the watchlist, in the list's order. It
// returns the ones it added, so a client can undo it.
func (s *ListService) AddToWatchlist(ctx context.Context, userID, id int64) (map[string]any, error) {
	if _, err := s.write.List(ctx, userID, id); err != nil {
		return nil, err
	}
	titles, err := s.write.Titles(ctx, userID, id, s.tracking.today())
	if err != nil {
		return nil, err
	}
	added := []repository.ListTitleRef{}
	status := StatusWatchlist
	for _, t := range titles {
		if t.WatchCount > 0 || t.Status != StatusNone {
			continue
		}
		if _, err := s.tracking.SetTitleState(ctx, userID, t.Kind, t.ID, TitleStateInput{Status: &status}); err != nil {
			return nil, err
		}
		added = append(added, repository.ListTitleRef{Kind: t.Kind, ID: t.ID})
	}
	return map[string]any{"added": added}, nil
}

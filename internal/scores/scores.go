// Package scores keeps the high score lists (a top list per difficulty)
// and persists them atomically as JSON in the data directory.
package scores

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/rom/mad-marbles/internal/levels"
)

// Entry is one high score.
type Entry struct {
	Name       string    `json:"name"`
	Score      int       `json:"score"`
	Level      int       `json:"level"`  // highest level reached (1-based)
	Levels     int       `json:"levels"` // levels completed
	Gems       int       `json:"gems"`
	Time       float64   `json:"time"` // seconds played
	Difficulty string    `json:"difficulty"`
	Date       time.Time `json:"date"`
}

// Submission is what the browser posts at the end of a game.
type Submission struct {
	Name       string  `json:"name"`
	Score      int     `json:"score"`
	Level      int     `json:"level"`
	Levels     int     `json:"levels"`
	Gems       int     `json:"gems"`
	Time       float64 `json:"time"`
	Difficulty string  `json:"difficulty"`
}

// Errors returned by Submit.
var (
	ErrInvalid     = errors.New("invalid score")
	ErrImplausible = errors.New("implausible score")
)

// Store holds all lists.
type Store struct {
	mu    sync.RWMutex
	path  string
	size  int
	lists map[string][]Entry
	now   func() time.Time
}

type fileFormat struct {
	Version int                `json:"version"`
	Lists   map[string][]Entry `json:"lists"`
}

// Open loads (or creates) the score file in dir.
func Open(dir string, size int) (*Store, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	s := &Store{path: filepath.Join(dir, "scores.json"), size: size, lists: map[string][]Entry{}, now: time.Now}
	b, err := os.ReadFile(s.path)
	switch {
	case errors.Is(err, os.ErrNotExist):
	case err != nil:
		return nil, err
	default:
		var f fileFormat
		if err := json.Unmarshal(b, &f); err != nil {
			// keep the broken file for inspection and start fresh
			_ = os.Rename(s.path, s.path+".corrupt-"+time.Now().UTC().Format("20060102T150405"))
		} else {
			for d, l := range f.Lists {
				if _, ok := levels.DifficultyByID(d); ok {
					s.lists[d] = trim(l, size)
				}
			}
		}
	}
	return s, nil
}

func trim(l []Entry, n int) []Entry {
	sort.SliceStable(l, func(i, j int) bool { return better(l[i], l[j]) })
	if len(l) > n {
		l = l[:n]
	}
	return l
}

func better(a, b Entry) bool {
	if a.Score != b.Score {
		return a.Score > b.Score
	}
	if a.Levels != b.Levels {
		return a.Levels > b.Levels
	}
	return a.Date.Before(b.Date)
}

// List returns a copy of the list of one difficulty.
func (s *Store) List(difficulty string) []Entry {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return append([]Entry{}, s.lists[difficulty]...)
}

// All returns every entry of every difficulty, best first.
func (s *Store) All() []Entry {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out []Entry
	for _, l := range s.lists {
		out = append(out, l...)
	}
	sort.SliceStable(out, func(i, j int) bool { return better(out[i], out[j]) })
	return out
}

// Qualifies reports whether score would enter the list of difficulty.
func (s *Store) Qualifies(difficulty string, score int) bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	l := s.lists[difficulty]
	return score > 0 && (len(l) < s.size || score > l[len(l)-1].Score)
}

// CleanName normalises a player name: printable, single spaced, 1..16 runes.
func CleanName(n string) string {
	var b strings.Builder
	space := false
	count := 0
	for _, r := range strings.TrimSpace(n) {
		if count >= 16 {
			break
		}
		if unicode.IsSpace(r) {
			if !space {
				b.WriteRune(' ')
				count++
			}
			space = true
			continue
		}
		if !unicode.IsPrint(r) || r == utf8.RuneError || strings.ContainsRune("<>&\"'`\\", r) {
			continue
		}
		space = false
		b.WriteRune(r)
		count++
	}
	return strings.TrimSpace(b.String())
}

// Validate checks a submission and returns the entry it would create.
func Validate(sub Submission) (Entry, error) {
	d, ok := levels.DifficultyByID(sub.Difficulty)
	if !ok {
		return Entry{}, fmt.Errorf("%w: unknown difficulty", ErrInvalid)
	}
	name := CleanName(sub.Name)
	if name == "" {
		return Entry{}, fmt.Errorf("%w: empty name", ErrInvalid)
	}
	n := len(levels.All())
	if sub.Score <= 0 || sub.Level < 1 || sub.Level > n || sub.Levels < 0 || sub.Levels > n || sub.Levels > sub.Level ||
		sub.Gems < 0 || sub.Time <= 0 || sub.Time > 24*3600 {
		return Entry{}, fmt.Errorf("%w: field out of range", ErrInvalid)
	}
	if sub.Levels < sub.Level-1 {
		return Entry{}, fmt.Errorf("%w: level and completed levels disagree", ErrInvalid)
	}
	// Plausibility: score bound by what the levels can give.
	if sub.Score > levels.MaxScore(sub.Levels, d) {
		return Entry{}, ErrImplausible
	}
	gems := 0
	for i, l := range levels.All() {
		if i <= sub.Levels {
			gems += len(l.Gems)
		}
	}
	if sub.Gems > gems {
		return Entry{}, ErrImplausible
	}
	// Finishing a course takes time: at least ~4 s per completed course.
	if sub.Time < float64(sub.Levels)*4 {
		return Entry{}, ErrImplausible
	}
	return Entry{Name: name, Score: sub.Score, Level: sub.Level, Levels: sub.Levels, Gems: sub.Gems, Time: sub.Time, Difficulty: d.ID}, nil
}

// Submit validates and records a score. It returns the 1-based rank or 0 if
// the score did not make the list.
func (s *Store) Submit(sub Submission) (int, Entry, error) {
	e, err := Validate(sub)
	if err != nil {
		return 0, e, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	e.Date = s.now().UTC().Truncate(time.Second)
	l := append(s.lists[e.Difficulty], e)
	l = trim(l, s.size)
	rank := 0
	for i := range l {
		if l[i] == e {
			rank = i + 1
		}
	}
	if rank == 0 {
		return 0, e, nil
	}
	s.lists[e.Difficulty] = l
	if err := s.saveLocked(); err != nil {
		return 0, e, err
	}
	return rank, e, nil
}

// saveLocked writes the lists atomically (temp file + fsync + rename).
func (s *Store) saveLocked() error {
	b, err := json.MarshalIndent(fileFormat{Version: 1, Lists: s.lists}, "", " ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(s.path), ".scores-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if err := tmp.Chmod(0o600); err != nil {
		tmp.Close()
		return err
	}
	if _, err := tmp.Write(b); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), s.path)
}

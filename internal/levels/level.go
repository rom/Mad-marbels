package levels

import (
	"fmt"
	"math"
)

// Level is one course, as sent to the browser (JSON).
type Level struct {
	ID       int    `json:"id"`
	Name     string `json:"name"`
	Subtitle string `json:"subtitle"`
	Theme    string `json:"theme"` // visual theme of the terrain, see web/js/themes.js
	Music    Music  `json:"music"`
	// TimeLimit in seconds at "normal" difficulty (scaled by the difficulty).
	TimeLimit float64 `json:"timeLimit"`

	W int `json:"w"`
	H int `json:"h"`
	// Kinds has W*H bytes, row major (index y*W+x).
	Kinds string `json:"kinds"`
	// Heights has W*H*4 corner heights: tl, tr, br, bl for each cell.
	Heights   []float64 `json:"heights"`
	MinHeight float64   `json:"minHeight"`
	MaxHeight float64   `json:"maxHeight"`

	Start       [2]float64   `json:"start"`
	StartDir    int          `json:"startDir"`
	Checkpoints [][2]float64 `json:"checkpoints"`
	Gems        []Gem        `json:"gems"`
	Enemies     []Enemy      `json:"enemies"`
}

// Summary is the short description of a level used in menus.
type Summary struct {
	ID        int     `json:"id"`
	Name      string  `json:"name"`
	Subtitle  string  `json:"subtitle"`
	Theme     string  `json:"theme"`
	TimeLimit float64 `json:"timeLimit"`
	Gems      int     `json:"gems"`
}

// Music describes the procedural soundtrack of a level. The browser
// composes the song from these parameters (web/js/music.js).
type Music struct {
	Seed  int    `json:"seed"`
	Tempo int    `json:"tempo"` // BPM
	Root  int    `json:"root"`  // MIDI note of the key's root
	Scale string `json:"scale"` // major, minor, dorian, mixolydian, phrygian, lydian, pentatonic, blues, harmonic
	Style string `json:"style"` // chill, drive, bounce, spooky, epic, funk, waltz, chip
}

// Point values, shared with the client and used for plausibility checks.
const (
	GemPoints        = 250
	LevelPoints      = 1000
	TimePointsPerSec = 50
	// MaxCarriedTime caps the time carried over to the next course.
	MaxCarriedTime = 120.0
)

// Difficulty is a named set of tuning parameters.
type Difficulty struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Index int    `json:"index"`
	Blurb string `json:"blurb"`
	// TimeScale multiplies each course's time limit.
	TimeScale float64 `json:"timeScale"`
	// MaxFall is the height (cells) the marble survives falling. Larger falls shatter it.
	MaxFall float64 `json:"maxFall"`
	// EnemySpeed multiplies enemy speeds.
	EnemySpeed float64 `json:"enemySpeed"`
	// Control multiplies the marble's acceleration from the player's input.
	Control float64 `json:"control"`
	// GuardRails stops the marble at edges instead of letting it fall off.
	GuardRails bool `json:"guardRails"`
	// RespawnPenalty is extra time (s) lost when the marble is lost.
	RespawnPenalty float64 `json:"respawnPenalty"`
	// ScoreMultiplier scales every point scored.
	ScoreMultiplier float64 `json:"scoreMultiplier"`
	// Lives: 0 means unlimited (only the clock ends the game).
	Lives int `json:"lives"`
}

// Difficulties from easiest to hardest.
var Difficulties = []Difficulty{
	{ID: "super-easy", Name: "Super easy", Index: 0, Blurb: "Guard rails everywhere, lots of time, nothing breaks.", TimeScale: 2.2, MaxFall: 1000, EnemySpeed: 0.5, Control: 1.15, GuardRails: true, RespawnPenalty: 0, ScoreMultiplier: 0.5},
	{ID: "easy", Name: "Easy", Index: 1, Blurb: "Plenty of time and sturdy glass.", TimeScale: 1.6, MaxFall: 5, EnemySpeed: 0.75, Control: 1.08, RespawnPenalty: 1, ScoreMultiplier: 0.75},
	{ID: "normal", Name: "Normal", Index: 2, Blurb: "The way the courses were meant to be rolled.", TimeScale: 1.0, MaxFall: 3.6, EnemySpeed: 1, Control: 1, RespawnPenalty: 2, ScoreMultiplier: 1},
	{ID: "hard", Name: "Hard", Index: 3, Blurb: "Less time, faster enemies, more fragile marble.", TimeScale: 0.85, MaxFall: 3, EnemySpeed: 1.2, Control: 1, RespawnPenalty: 3, ScoreMultiplier: 1.5},
	{ID: "super-hard", Name: "Super hard", Index: 4, Blurb: "For marble masters. Five marbles only.", TimeScale: 0.75, MaxFall: 2.6, EnemySpeed: 1.4, Control: 0.97, RespawnPenalty: 4, ScoreMultiplier: 2, Lives: 5},
	{ID: "insane", Name: "Insane", Index: 5, Blurb: "Three marbles. No mercy. Good luck.", TimeScale: 0.7, MaxFall: 2.2, EnemySpeed: 1.65, Control: 0.95, RespawnPenalty: 5, ScoreMultiplier: 3, Lives: 3},
}

// DifficultyByID returns the difficulty with the given id.
func DifficultyByID(id string) (Difficulty, bool) {
	for _, d := range Difficulties {
		if d.ID == id {
			return d, true
		}
	}
	return Difficulty{}, false
}

var all []Level

// All returns every level, built once.
func All() []Level {
	if all == nil {
		all = build()
	}
	return all
}

// Get returns level id (1-based).
func Get(id int) (Level, bool) {
	ls := All()
	if id < 1 || id > len(ls) {
		return Level{}, false
	}
	return ls[id-1], true
}

// Summaries lists all levels for menus.
func Summaries() []Summary {
	var out []Summary
	for _, l := range All() {
		out = append(out, Summary{ID: l.ID, Name: l.Name, Subtitle: l.Subtitle, Theme: l.Theme, TimeLimit: l.TimeLimit, Gems: len(l.Gems)})
	}
	return out
}

// MaxScore is a generous upper bound of the score reachable by finishing
// `levelsDone` courses and collecting gems in the next one at difficulty d.
// The server rejects scores above it.
func MaxScore(levelsDone int, d Difficulty) int {
	ls := All()
	total := 0.0
	carried := 0.0
	for i := 0; i < len(ls) && i <= levelsDone; i++ {
		l := ls[i]
		total += float64(len(l.Gems)) * GemPoints
		if i < levelsDone {
			// all time could at most be left over
			avail := math.Min(MaxCarriedTime, carried) + l.TimeLimit*d.TimeScale
			total += LevelPoints + avail*TimePointsPerSec
			carried = avail
		}
	}
	return int(math.Ceil(total*d.ScoreMultiplier)) + 1
}

// build assembles all courses and fills in derived fields.
func build() []Level {
	makers := []func() (Level, *Builder){
		level01, level02, level03, level04, level05,
		level06, level07, level08, level09, level10,
		level11, level12, level13, level14, level15,
		level16, level17, level18, level19, level20,
		level21, level22,
	}
	var out []Level
	for i, mk := range makers {
		meta, b := mk()
		meta.ID = i + 1
		l := b.Finish(meta)
		if len(b.overlaps) > 0 {
			panic(fmt.Sprintf("levels: level %d (%s) overlaps itself at %v", i+1, meta.Name, b.overlaps))
		}
		if l.TimeLimit == 0 {
			l.TimeLimit = math.Round(float64(b.length)/2.2 + 14)
		}
		out = append(out, l)
	}
	return out
}

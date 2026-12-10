package levels

import (
	"encoding/json"
	"math"
	"testing"
)

func kindAt(l Level, x, y int) byte {
	if x < 0 || y < 0 || x >= l.W || y >= l.H {
		return Void
	}
	return l.Kinds[y*l.W+x]
}

// edge returns the two corner heights of cell (x,y) on side d (0:+x,1:+y,2:-x,3:-y).
func edge(l Level, x, y, d int) (float64, float64) {
	h := l.Heights[(y*l.W+x)*4:]
	switch d {
	case 0:
		return h[1], h[2]
	case 1:
		return h[3], h[2]
	case 2:
		return h[0], h[3]
	default:
		return h[0], h[1]
	}
}

func walkable(k byte) bool {
	return k != Void && k != Acid && k != Rail && k != Pillar
}

// reachable runs a flood fill over cells with the movement rules of the
// physics: no climbing steps higher than 0.2, no drops higher than maxFall,
// short jumps (up to 3 void cells) onto lower or equal ground.
func reachable(l Level, maxFall float64) map[[2]int]bool {
	dx := []int{1, 0, -1, 0}
	dy := []int{0, 1, 0, -1}
	sx, sy := int(l.Start[0]), int(l.Start[1])
	seen := map[[2]int]bool{{sx, sy}: true}
	q := [][2]int{{sx, sy}}
	for len(q) > 0 {
		c := q[0]
		q = q[1:]
		for d := 0; d < 4; d++ {
			a0, a1 := edge(l, c[0], c[1], d)
			for jump := 1; jump <= 4; jump++ {
				nx, ny := c[0]+dx[d]*jump, c[1]+dy[d]*jump
				k := kindAt(l, nx, ny)
				if !walkable(k) {
					if jump == 1 && k != Void {
						break
					}
					continue
				}
				b0, b1 := edge(l, nx, ny, (d+2)%4)
				rise := math.Max(b0-a0, b1-a1)
				if jump > 1 {
					rise += 0.3 // a jump must land lower
				}
				fall := math.Max(a0-b0, a1-b1)
				if rise <= 0.2 && fall <= maxFall {
					p := [2]int{nx, ny}
					if !seen[p] {
						seen[p] = true
						q = append(q, p)
					}
				}
				break
			}
		}
	}
	return seen
}

func TestLevels(t *testing.T) {
	ls := All()
	if len(ls) < 20 {
		t.Fatalf("want at least 20 levels, have %d", len(ls))
	}
	names := map[string]bool{}
	for _, l := range ls {
		if names[l.Name] {
			t.Errorf("duplicate level name %q", l.Name)
		}
		names[l.Name] = true
		if len(l.Kinds) != l.W*l.H || len(l.Heights) != l.W*l.H*4 {
			t.Fatalf("level %d: bad sizes", l.ID)
		}
		if l.TimeLimit < 20 {
			t.Errorf("level %d: time limit %v too short", l.ID, l.TimeLimit)
		}
		if l.Music.Tempo == 0 || l.Theme == "" {
			t.Errorf("level %d: missing music or theme", l.ID)
		}
		on := func(what string, x, y float64) {
			if k := kindAt(l, int(x), int(y)); !walkable(k) {
				t.Errorf("level %d (%s): %s at (%.1f,%.1f) is on %q", l.ID, l.Name, what, x, y, k)
			}
		}
		on("start", l.Start[0], l.Start[1])
		for _, c := range l.Checkpoints {
			on("checkpoint", c[0], c[1])
		}
		for _, g := range l.Gems {
			on("gem", g.X, g.Y)
		}
		for _, d := range []float64{3.6, 2.2} { // normal and insane
			r := reachable(l, d)
			goal := false
			for p := range r {
				if kindAt(l, p[0], p[1]) == Goal {
					goal = true
				}
			}
			if !goal {
				t.Errorf("level %d (%s): goal not reachable with max fall %v (reached %d cells)", l.ID, l.Name, d, len(r))
			}
			if d == 3.6 {
				for _, c := range l.Checkpoints {
					if !r[[2]int{int(c[0]), int(c[1])}] {
						t.Errorf("level %d (%s): checkpoint (%.1f,%.1f) unreachable", l.ID, l.Name, c[0], c[1])
					}
				}
			}
		}
		for _, e := range l.Enemies {
			if len(e.Path) == 0 || e.Speed <= 0 {
				t.Errorf("level %d: bad enemy %+v", l.ID, e)
			}
		}
		if _, err := json.Marshal(l); err != nil {
			t.Fatal(err)
		}
	}
}

func TestMaxScore(t *testing.T) {
	n, _ := DifficultyByID("normal")
	i, _ := DifficultyByID("insane")
	if MaxScore(0, n) <= 0 || MaxScore(5, n) <= MaxScore(4, n) || MaxScore(5, i) <= MaxScore(5, n) {
		t.Fatal("MaxScore not monotonic")
	}
}

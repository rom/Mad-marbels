// Package levels defines the courses of Mad Marbles.
//
// A course is an isometric height map: a grid of cells, each with its own
// four corner heights (so a cell can be flat, a ramp, a bank or any twisted
// quad, and neighbouring cells can have a step between them) and a kind
// (floor, ice, sticky mud, acid, conveyor, spring, goal, ...). Cells that are
// never set are void: the marble falls through them.
//
// Courses are not drawn by hand cell by cell. They are "driven" by a turtle
// (Builder) that lays a band of track ahead of itself: flat stretches,
// ramps, waves, half pipes, turns, narrow bridges, drops, gaps. Because the
// turtle only ever lays track that connects to where it stands, a course is
// connected by construction; tests additionally check that every goal can be
// reached from the start with the movement rules of the physics engine.
package levels

import (
	"fmt"
	"math"
	"sort"
)

// Direction of travel of the builder turtle. The camera looks from +x+y, so
// +X and +Y run "down" the screen (towards the viewer), like Marble Madness.
type Direction int

const (
	PlusX Direction = iota
	PlusY
	MinusX
	MinusY
)

// Kinds of cell. They are single ASCII bytes so a level's kinds can be sent
// to the browser as one compact string.
const (
	Void     byte = '.'
	Floor    byte = '#'
	Goal     byte = 'G'
	Ice      byte = 'I'
	Sticky   byte = 'S'
	Acid     byte = 'A'
	Spring   byte = 'J' // jump pad
	ConvPX   byte = '>' // conveyor pushing +x
	ConvMX   byte = '<' // conveyor pushing -x
	ConvPY   byte = 'v' // conveyor pushing +y
	ConvMY   byte = '^' // conveyor pushing -y
	Checkpnt byte = 'C'
	Rail     byte = 'R' // raised guard rail block
	Pillar   byte = 'P' // tall obstacle block
)

type cell struct {
	h    [4]float64 // corner heights: tl(x,y), tr(x+1,y), br(x+1,y+1), bl(x,y+1)
	kind byte
	seg  int // segment that laid the cell (overlap detection)
}

// Enemy describes a hazard that moves.
type Enemy struct {
	Type string `json:"type"` // "steelie" (chasing marble), "muncher" (patrols a path, eats the marble), "vacuum" (pulls), "bird" (flies over a path)
	// Path waypoints in world coordinates (cell units). Steelies use the first
	// point as their spawn point.
	Path  [][2]float64 `json:"path"`
	Speed float64      `json:"speed"` // cells per second at "normal" difficulty
	// MinDifficulty is the index of the easiest difficulty this enemy appears in
	// (0 = super easy).
	MinDifficulty int `json:"minDifficulty"`
}

// Gem is a collectible worth points (and a little time on some courses).
type Gem struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
}

// Builder lays track like a turtle.
type Builder struct {
	cells map[[2]int]*cell

	dir   Direction
	front int     // index (along the axis of travel) of the next row/column to lay
	lat   int     // smallest lateral index of the band
	width int     // band width in cells
	h     float64 // height at the turtle's front edge

	rails bool // lay guard rails at both sides of the band
	kind  byte // kind of cells laid by the next segments

	seg      int      // current segment number
	length   int      // rows of track laid (for the default time limit)
	overlaps []string // cells of a segment that overwrote an earlier segment

	start       [2]float64
	startDir    Direction
	checkpoints [][2]float64
	gems        []Gem
	enemies     []Enemy
}

// NewBuilder starts a course at cell (x, y) travelling in dir with a band of
// the given width and the given height. A 3-deep start pad is laid.
func NewBuilder(x, y int, dir Direction, width int, h float64) *Builder {
	b := &Builder{cells: map[[2]int]*cell{}, dir: dir, width: width, h: h, kind: Floor, startDir: dir}
	switch dir {
	case PlusX, MinusX:
		b.front, b.lat = x, y
	default:
		b.front, b.lat = y, x
	}
	sx, sy := b.at(1, float64(width)/2)
	b.start = [2]float64{sx, sy}
	b.Flat(3)
	return b
}

func (b *Builder) sign() int {
	if b.dir == PlusX || b.dir == PlusY {
		return 1
	}
	return -1
}

func (b *Builder) alongX() bool { return b.dir == PlusX || b.dir == MinusX }

// cellAt maps (step s along the travel axis from the front, lateral k) to grid coordinates.
func (b *Builder) cellAt(s, k int) (int, int) {
	a := b.front + s*b.sign()
	l := b.lat + k
	if b.alongX() {
		return a, l
	}
	return l, a
}

// at maps continuous turtle coordinates (t along from the front edge, u
// lateral from the band's low edge) to world coordinates.
func (b *Builder) at(t, u float64) (float64, float64) {
	var a float64
	if b.sign() > 0 {
		a = float64(b.front) + t
	} else {
		a = float64(b.front+1) - t
	}
	l := float64(b.lat) + u
	if b.alongX() {
		return a, l
	}
	return l, a
}

// Here returns world coordinates of the point t cells ahead of the turtle at
// lateral offset u (0..width) — used to place enemies and gems.
func (b *Builder) Here(t, u float64) [2]float64 {
	x, y := b.at(t, u)
	return [2]float64{x, y}
}

// set stores a cell whose corner heights are given by f(t, u) in turtle
// coordinates relative to this segment (t: 0..n along, u: 0..width lateral).
func (b *Builder) set(s, k int, kind byte, f func(t, u float64) float64, overwrite bool) {
	x, y := b.cellAt(s, k)
	key := [2]int{x, y}
	if c, ok := b.cells[key]; ok {
		if !overwrite {
			return
		}
		if c.seg != b.seg && c.kind != Rail && kind != Rail {
			b.overlaps = append(b.overlaps, fmt.Sprintf("(%d,%d)", x, y))
		}
	}
	t0, t1 := float64(s), float64(s+1)
	u0, u1 := float64(k), float64(k+1)
	var c cell
	c.kind = kind
	c.seg = b.seg
	// corner (t,u) heights
	back0, back1 := f(t0, u0), f(t0, u1)
	frnt0, frnt1 := f(t1, u0), f(t1, u1)
	// Map turtle corners onto tl,tr,br,bl.
	switch b.dir {
	case PlusX: // t→+x, u→+y
		c.h = [4]float64{back0, frnt0, frnt1, back1}
	case MinusX: // t→-x, u→+y
		c.h = [4]float64{frnt0, back0, back1, frnt1}
	case PlusY: // t→+y, u→+x
		c.h = [4]float64{back0, back1, frnt1, frnt0}
	case MinusY: // t→-y, u→+x
		c.h = [4]float64{frnt0, frnt1, back1, back0}
	}
	for i := range c.h {
		c.h[i] = math.Round(c.h[i]*100) / 100
	}
	b.cells[key] = &c
}

// segment lays n rows of the band with height profile f and advances.
func (b *Builder) segment(n int, f func(t, u float64) float64, endH float64) *Builder {
	b.seg++
	for s := 0; s < n; s++ {
		for k := 0; k < b.width; k++ {
			b.set(s, k, b.kind, f, true)
		}
		if b.rails {
			w := float64(b.width)
			b.set(s, -1, Rail, func(t, u float64) float64 { return f(t, 0) + 0.6 }, false)
			b.set(s, b.width, Rail, func(t, u float64) float64 { return f(t, w) + 0.6 }, false)
		}
	}
	b.length += n
	b.front += n * b.sign()
	b.h = endH
	return b
}

// Conveyor returns the conveyor kind pushing in direction d.
func Conveyor(d Direction) byte {
	return [4]byte{ConvPX, ConvPY, ConvMX, ConvMY}[d]
}

// Dir returns the turtle's current direction.
func (b *Builder) Dir() Direction { return b.dir }

// Kind sets the kind of the following cells.
func (b *Builder) Kind(k byte) *Builder { b.kind = k; return b }

// Rails turns guard rails on or off for the following segments.
func (b *Builder) Rails(on bool) *Builder { b.rails = on; return b }

// Flat lays n flat rows.
func (b *Builder) Flat(n int) *Builder {
	h := b.h
	return b.segment(n, func(t, u float64) float64 { return h }, h)
}

// Slope lays a straight ramp of n rows changing height by dh.
func (b *Builder) Slope(n int, dh float64) *Builder {
	h := b.h
	return b.segment(n, func(t, u float64) float64 { return h + dh*t/float64(n) }, h+dh)
}

// Curve lays a smoothly accelerating ramp (eased), changing height by dh.
func (b *Builder) Curve(n int, dh float64) *Builder {
	h := b.h
	return b.segment(n, func(t, u float64) float64 {
		x := t / float64(n)
		return h + dh*(1-math.Cos(x*math.Pi))/2
	}, h+dh)
}

// Waves lays n rows of rolling bumps of the given amplitude while changing height by dh.
func (b *Builder) Waves(n int, dh, amp float64, periods float64) *Builder {
	h := b.h
	// Keep every uphill part climbable from standstill: the marble's input
	// acceleration beats gravity on slopes up to about 0.4.
	if maxAmp := (0.32 + math.Abs(dh)/float64(n)) * float64(n) / (2 * math.Pi * periods); amp > maxAmp {
		amp = maxAmp
	}
	return b.segment(n, func(t, u float64) float64 {
		x := t / float64(n)
		return h + dh*x + amp*math.Sin(x*periods*2*math.Pi)
	}, h+dh)
}

// Bank lays a ramp that is also tilted sideways: the lateral far side is
// higher by tilt (negative tilts the other way).
func (b *Builder) Bank(n int, dh, tilt float64) *Builder {
	h, w := b.h, float64(b.width)
	return b.segment(n, func(t, u float64) float64 {
		return h + dh*t/float64(n) + tilt*(u/w-0.5)*2*sideMask(t, float64(n))
	}, h+dh)
}

// sideMask fades a sideways tilt in and out so a banked segment joins its
// neighbours without steps.
func sideMask(t, n float64) float64 {
	e := math.Min(1.5, n/3)
	if t < e {
		return t / e
	}
	if t > n-e {
		return (n - t) / e
	}
	return 1
}

// HalfPipe lays a U-shaped channel: the sides are higher than the middle by depth.
func (b *Builder) HalfPipe(n int, dh, depth float64) *Builder {
	h, w := b.h, float64(b.width)
	return b.segment(n, func(t, u float64) float64 {
		c := (u/w - 0.5) * 2
		return h + dh*t/float64(n) + depth*c*c*sideMask(t, float64(n))
	}, h+dh)
}

// Ridge lays an inverted half pipe: a hog's back with the middle higher by height.
func (b *Builder) Ridge(n int, dh, height float64) *Builder {
	h, w := b.h, float64(b.width)
	return b.segment(n, func(t, u float64) float64 {
		c := (u/w - 0.5) * 2
		return h + dh*t/float64(n) + height*(1-c*c)*sideMask(t, float64(n))
	}, h+dh)
}

// Kicker lays one short upward ramp that launches a fast marble into the
// air, ahead of a gap.
func (b *Builder) Kicker() *Builder { return b.Slope(1, 0.35) }

// Drop lowers (or raises) the turtle without laying track: the next segment
// starts with a step (a cliff when dh is negative).
func (b *Builder) Drop(dh float64) *Builder { b.h += dh; return b }

// Gap skips n rows (void), the marble must jump it.
func (b *Builder) Gap(n int) *Builder {
	b.front += n * b.sign()
	return b
}

// Width changes the band width; offset shifts the band's low lateral edge.
// Use it for bridges (narrow) and plazas (wide).
func (b *Builder) Width(w, offset int) *Builder {
	b.lat += offset
	b.width = w
	return b
}

// Center narrows or widens the band around its current centre.
func (b *Builder) Center(w int) *Builder {
	off := (b.width - w) / 2
	return b.Width(w, off)
}

// Turn lays a flat square corner of width×width and continues in the new
// direction. Only 90° turns are allowed.
func (b *Builder) Turn(d Direction) *Builder {
	if d == b.dir || (d+2)%4 == b.dir {
		panic(fmt.Sprintf("levels: invalid turn %d→%d", b.dir, d))
	}
	w := b.width
	// lay the corner square (same segment number as the track before it,
	// rails of the old direction may be overwritten by the new band)
	b.Flat(w)
	if b.rails { // close the outer side of the corner
		for k := -1; k <= w; k++ {
			h := b.h
			b.set(0, k, Rail, func(t, u float64) float64 { return h + 0.6 }, false)
		}
	}
	// The square occupies along [front-w*sign, front) and lateral [lat, lat+w).
	var a0 int // smallest along index of the square
	if b.sign() > 0 {
		a0 = b.front - w
	} else {
		a0 = b.front + 1
	}
	newLat := a0 // the new band's lateral axis is the old travel axis
	var newFront int
	if d == PlusX || d == PlusY {
		newFront = b.lat + w
	} else {
		newFront = b.lat - 1
	}
	b.dir = d
	b.front, b.lat = newFront, newLat
	return b
}

// Checkpoint marks the next row as a checkpoint (respawn point).
func (b *Builder) Checkpoint() *Builder {
	k := b.kind
	b.kind = Checkpnt
	b.Flat(1)
	b.kind = k
	// centre of the row just laid
	x, y := b.at(-0.5, float64(b.width)/2)
	b.checkpoints = append(b.checkpoints, [2]float64{x, y})
	return b
}

// Gems scatters n gems along the next `length` rows in a line at lateral u.
func (b *Builder) Gems(n int, length float64, u float64) *Builder {
	for i := 0; i < n; i++ {
		t := 0.5 + length*float64(i)/float64(max(1, n))
		x, y := b.at(t, u)
		b.gems = append(b.gems, Gem{X: x, Y: y})
	}
	return b
}

// GemAt places one gem t rows ahead at lateral u.
func (b *Builder) GemAt(t, u float64) *Builder {
	x, y := b.at(t, u)
	b.gems = append(b.gems, Gem{X: x, Y: y})
	return b
}

// Muncher adds a patrolling muncher moving between turtle points (t0,u0) and (t1,u1).
func (b *Builder) Muncher(t0, u0, t1, u1, speed float64, minDiff int) *Builder {
	b.enemies = append(b.enemies, Enemy{Type: "muncher", Path: [][2]float64{b.Here(t0, u0), b.Here(t1, u1)}, Speed: speed, MinDifficulty: minDiff})
	return b
}

// Steelie adds a black marble that chases the player, spawning at (t,u).
func (b *Builder) Steelie(t, u, speed float64, minDiff int) *Builder {
	b.enemies = append(b.enemies, Enemy{Type: "steelie", Path: [][2]float64{b.Here(t, u)}, Speed: speed, MinDifficulty: minDiff})
	return b
}

// Bird adds a swooping bird flying a loop between two points: it knocks the marble.
func (b *Builder) Bird(t0, u0, t1, u1, speed float64, minDiff int) *Builder {
	b.enemies = append(b.enemies, Enemy{Type: "bird", Path: [][2]float64{b.Here(t0, u0), b.Here(t1, u1)}, Speed: speed, MinDifficulty: minDiff})
	return b
}

// Vacuum adds a pulling vortex at (t,u) with the given strength.
func (b *Builder) Vacuum(t, u, strength float64, minDiff int) *Builder {
	b.enemies = append(b.enemies, Enemy{Type: "vacuum", Path: [][2]float64{b.Here(t, u)}, Speed: strength, MinDifficulty: minDiff})
	return b
}

// Block raises the cells in rows [t0,t1) and lateral [u0,u1) of the *next*
// segment area by dh with the given kind (Pillar for obstacles). Call it
// right after the segment it decorates with negative t (rows behind the
// turtle), e.g. Block(-4,-2, 1,3, 1.5).
func (b *Builder) Block(t0, t1, u0, u1 int, dh float64, kind byte) *Builder {
	for s := t0; s < t1; s++ {
		for k := u0; k < u1; k++ {
			x, y := b.cellAt(s, k)
			if c, ok := b.cells[[2]int{x, y}]; ok {
				for i := range c.h {
					c.h[i] += dh
				}
				c.kind = kind
			}
		}
	}
	return b
}

// Hole removes the cells in rows [t0,t1) and lateral [u0,u1) relative to the turtle front.
func (b *Builder) Hole(t0, t1, u0, u1 int) *Builder {
	for s := t0; s < t1; s++ {
		for k := u0; k < u1; k++ {
			x, y := b.cellAt(s, k)
			delete(b.cells, [2]int{x, y})
		}
	}
	return b
}

// Paint changes the kind of cells relative to the turtle front.
func (b *Builder) Paint(t0, t1, u0, u1 int, kind byte) *Builder {
	for s := t0; s < t1; s++ {
		for k := u0; k < u1; k++ {
			x, y := b.cellAt(s, k)
			if c, ok := b.cells[[2]int{x, y}]; ok {
				c.kind = kind
			}
		}
	}
	return b
}

// Finish lays the goal area (3 rows) and returns the finished level.
func (b *Builder) Finish(meta Level) Level {
	b.kind = Goal
	b.rails = false
	b.Flat(3)

	// bounding box
	minX, minY, maxX, maxY := math.MaxInt, math.MaxInt, math.MinInt, math.MinInt
	for k := range b.cells {
		minX, minY = min(minX, k[0]), min(minY, k[1])
		maxX, maxY = max(maxX, k[0]), max(maxY, k[1])
	}
	const margin = 2
	ox, oy := minX-margin, minY-margin
	w, h := maxX-minX+1+2*margin, maxY-minY+1+2*margin
	lv := meta
	lv.W, lv.H = w, h
	kinds := make([]byte, w*h)
	heights := make([]float64, w*h*4)
	minH, maxH := math.Inf(1), math.Inf(-1)
	for i := range kinds {
		kinds[i] = Void
	}
	keys := make([][2]int, 0, len(b.cells))
	for k := range b.cells {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		if keys[i][1] != keys[j][1] {
			return keys[i][1] < keys[j][1]
		}
		return keys[i][0] < keys[j][0]
	})
	for _, k := range keys {
		c := b.cells[k]
		x, y := k[0]-ox, k[1]-oy
		i := y*w + x
		kinds[i] = c.kind
		copy(heights[i*4:i*4+4], c.h[:])
		for _, v := range c.h {
			minH, maxH = math.Min(minH, v), math.Max(maxH, v)
		}
	}
	lv.Kinds = string(kinds)
	lv.Heights = heights
	lv.MinHeight, lv.MaxHeight = minH, maxH
	off := func(p [2]float64) [2]float64 { return [2]float64{p[0] - float64(ox), p[1] - float64(oy)} }
	lv.Start = off(b.start)
	lv.StartDir = int(b.startDir)
	lv.Checkpoints, lv.Gems, lv.Enemies = [][2]float64{}, []Gem{}, []Enemy{}
	for _, c := range b.checkpoints {
		lv.Checkpoints = append(lv.Checkpoints, off(c))
	}
	for _, g := range b.gems {
		p := off([2]float64{g.X, g.Y})
		lv.Gems = append(lv.Gems, Gem{X: p[0], Y: p[1]})
	}
	for _, e := range b.enemies {
		e2 := e
		e2.Path = nil
		for _, p := range e.Path {
			e2.Path = append(e2.Path, off(p))
		}
		lv.Enemies = append(lv.Enemies, e2)
	}
	return lv
}

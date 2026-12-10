package levels

// The courses. Each function drives a Builder from the start pad to the
// goal. Heights start high and mostly fall towards the viewer (+x/+y), like
// the classic. Enemies carry the easiest difficulty index they appear in.
//
// Difficulty indices: 0 super easy, 1 easy, 2 normal, 3 hard, 4 super hard, 5 insane.

// 1 — a gentle introduction with guard rails.
func level01() (Level, *Builder) {
	b := NewBuilder(0, 0, PlusX, 5, 40).Rails(true)
	b.Gems(3, 6, 2.5).Flat(6)
	b.Slope(6, -2)
	b.Turn(PlusY)
	b.Gems(3, 7, 2.5).Slope(8, -3)
	b.Checkpoint()
	b.Turn(PlusX)
	b.Flat(2).Rails(false)
	b.Gems(2, 5, 1).Slope(6, -2).Flat(3)
	return Level{Name: "First Roll", Subtitle: "Practice makes perfect", Theme: "classic",
		Music: Music{Seed: 101, Tempo: 96, Root: 60, Scale: "major", Style: "chill"}, TimeLimit: 60}, b
}

// 2 — first drops and a wavy road.
func level02() (Level, *Builder) {
	b := NewBuilder(0, 0, PlusX, 4, 40)
	b.Flat(3).Gems(3, 7, 2).Curve(8, -4)
	b.Turn(PlusY).Flat(2).Drop(-1).Flat(3)
	b.Gems(2, 5, 1).Slope(6, -2)
	b.Checkpoint()
	b.Turn(PlusX).Gems(4, 10, 2).Waves(10, -2, 0.35, 2)
	b.Turn(PlusY).Slope(7, -3).Flat(2)
	return Level{Name: "Downhill Dash", Subtitle: "Mind the step", Theme: "candy",
		Music: Music{Seed: 202, Tempo: 112, Root: 62, Scale: "mixolydian", Style: "bounce"}}, b
}

// 3 — zig zag with narrowing track.
func level03() (Level, *Builder) {
	b := NewBuilder(0, 0, PlusY, 4, 40).Rails(true)
	b.Slope(5, -1.5).Turn(PlusX).GemAt(2, 2).Slope(5, -1.5)
	b.Rails(false).Center(3)
	b.Turn(PlusY).GemAt(2, 1.5).Slope(6, -2)
	b.Turn(PlusX).Slope(6, -2)
	b.Checkpoint()
	b.Turn(PlusY).GemAt(3, 1.5).Slope(6, -2)
	b.Center(2)
	b.Turn(PlusX).GemAt(3, 1).Slope(7, -2.5)
	b.Turn(PlusY).Slope(5, -2).Center(4)
	b.Flat(2)
	return Level{Name: "Zig Zag", Subtitle: "Left, right, left, right", Theme: "meadow",
		Music: Music{Seed: 303, Tempo: 120, Root: 57, Scale: "dorian", Style: "drive"}}, b
}

// 4 — rolling hills, ridges and the first muncher.
func level04() (Level, *Builder) {
	b := NewBuilder(0, 0, PlusX, 5, 40)
	b.Flat(2).Gems(4, 12, 2.5).Waves(12, -3, 0.5, 3)
	b.Turn(PlusY)
	b.Muncher(2, 0.5, 2, 4.5, 1.4, 1)
	b.Ridge(8, -2, 0.8)
	b.Checkpoint()
	b.Turn(PlusX).Gems(3, 9, 1).Waves(10, -2, 0.6, 2)
	b.Muncher(1, 0.5, 6, 4.5, 1.6, 2)
	b.Turn(PlusY).HalfPipe(10, -3, 1)
	b.Flat(2)
	return Level{Name: "Rolling Hills", Subtitle: "Up, down, chomp", Theme: "jungle",
		Music: Music{Seed: 404, Tempo: 104, Root: 55, Scale: "pentatonic", Style: "funk"}}, b
}

// 5 — slippery ice plaza with holes and conveyors.
func level05() (Level, *Builder) {
	b := NewBuilder(0, 0, PlusX, 4, 40)
	b.Slope(5, -2)
	b.Width(8, -2).Kind(Ice).Flat(10)
	b.Hole(-8, -6, 1, 3).Hole(-5, -3, 5, 7).Hole(-3, -1, 2, 4)
	b.GemAt(-7, 6).GemAt(-4, 1.5).GemAt(-2, 6)
	b.Kind(Floor).Center(4).Checkpoint()
	b.Turn(PlusY).Kind(Ice).Slope(8, -3)
	b.Kind(Conveyor(MinusX)).Flat(4).Kind(Floor)
	b.GemAt(-2, 3)
	b.Turn(PlusX).Kind(Ice).Waves(8, -2, 0.3, 2).Kind(Floor)
	b.Flat(2)
	return Level{Name: "Ice Palace", Subtitle: "No grip, no mercy", Theme: "glacier",
		Music: Music{Seed: 505, Tempo: 88, Root: 64, Scale: "lydian", Style: "chill"}}, b
}

// 6 — half pipes with chasing steelies.
func level06() (Level, *Builder) {
	b := NewBuilder(0, 0, PlusY, 5, 40)
	b.Flat(2).Gems(3, 10, 2.5).HalfPipe(12, -4, 1.2)
	b.Steelie(8, 2.5, 6, 1)
	b.Turn(PlusX).HalfPipe(10, -3, 1)
	b.Checkpoint()
	b.Steelie(4, 1, 6.5, 0).Steelie(6, 4, 6.5, 3)
	b.Turn(PlusY).Gems(3, 9, 2.5).Slope(10, -3)
	b.Turn(PlusX).Flat(4)
	return Level{Name: "Steelie Alley", Subtitle: "Something heavy is rolling", Theme: "midnight",
		Music: Music{Seed: 606, Tempo: 132, Root: 52, Scale: "minor", Style: "drive"}}, b
}

// 7 — narrow bridges.
func level07() (Level, *Builder) {
	b := NewBuilder(0, 0, PlusX, 4, 40).Rails(true)
	b.Slope(4, -1).Rails(false)
	b.Center(2).Gems(3, 8, 1).Slope(8, -2)
	b.Center(4).Flat(2)
	b.Turn(PlusY).Center(1).Gems(2, 6, 0.5).Flat(6).Center(4).Flat(1)
	b.Checkpoint()
	b.Turn(PlusX).Width(1, 0).Slope(6, -2).Width(4, 0).Flat(1).Width(1, 3).Slope(6, -2).Width(4, -3).Flat(2)
	b.GemAt(-1, 2)
	b.Turn(PlusY).Center(2).Bank(8, -3, 0.4).Center(4).Flat(2)
	return Level{Name: "Rope Bridges", Subtitle: "Steady hands", Theme: "sunset",
		Music: Music{Seed: 707, Tempo: 100, Root: 59, Scale: "harmonic", Style: "waltz"}}, b
}

// 8 — acid pools and munchers.
func level08() (Level, *Builder) {
	b := NewBuilder(0, 0, PlusX, 6, 40)
	b.Slope(10, -3)
	b.Paint(-8, -6, 0, 3, Acid).Paint(-5, -3, 3, 6, Acid).Paint(-2, -1, 1, 4, Acid)
	b.GemAt(-7, 4.5).GemAt(-4, 1.5)
	b.Muncher(1, 0.5, 1, 5.5, 1.8, 1)
	b.Flat(3).Checkpoint()
	b.Turn(PlusY).Slope(12, -4)
	b.Paint(-11, -9, 2, 6, Acid).Paint(-7, -5, 0, 4, Acid).Paint(-3, -2, 2, 6, Acid)
	b.GemAt(-10, 1).GemAt(-6, 5).GemAt(-2.5, 1)
	b.Muncher(1, 0.5, 4, 5.5, 2, 2).Muncher(1, 5.5, 4, 0.5, 2, 4)
	b.Turn(PlusX).Slope(6, -2).Flat(2)
	return Level{Name: "Acid Rain", Subtitle: "Don't touch the green stuff", Theme: "toxic",
		Music: Music{Seed: 808, Tempo: 126, Root: 50, Scale: "phrygian", Style: "spooky"}}, b
}

// 9 — conveyor factory with pillars.
func level09() (Level, *Builder) {
	b := NewBuilder(0, 0, PlusY, 5, 40).Rails(true)
	b.Kind(Conveyor(PlusY)).Flat(6).Kind(Floor).Rails(false)
	b.Turn(PlusX)
	b.Flat(10).Block(-9, -8, 1, 2, 1.5, Pillar).Block(-6, -5, 3, 4, 1.5, Pillar).Block(-3, -2, 1, 2, 1.5, Pillar)
	b.Paint(-10, -1, 4, 5, Conveyor(MinusY)).Paint(-10, -1, 0, 1, Conveyor(PlusY))
	b.GemAt(-7.5, 2.5).GemAt(-4.5, 1.5)
	b.Checkpoint()
	b.Turn(PlusY).Kind(Conveyor(PlusX)).Slope(8, -3).Kind(Floor)
	b.GemAt(-4, 0.6)
	b.Turn(PlusX).Kind(Conveyor(MinusX)).Flat(5).Kind(Floor).Slope(5, -2)
	b.Steelie(-3, 2.5, 5.5, 2)
	b.Flat(2)
	return Level{Name: "Conveyor Works", Subtitle: "Going against the flow", Theme: "factory",
		Music: Music{Seed: 909, Tempo: 140, Root: 53, Scale: "minor", Style: "chip"}}, b
}

// 10 — jump pads over gaps.
func level10() (Level, *Builder) {
	b := NewBuilder(0, 0, PlusX, 4, 40).Rails(true)
	b.Slope(5, -1).Rails(false)
	b.Kind(Spring).Flat(1).Kind(Floor).Gap(2).Drop(-0.5).GemAt(1.5, 2).Flat(4)
	b.Turn(PlusY).Slope(4, -1)
	b.Kind(Spring).Flat(1).Kind(Floor).Gap(2).Drop(-0.5).GemAt(1.5, 2).Flat(3)
	b.Checkpoint()
	b.Turn(PlusX).Slope(6, -2)
	b.Kind(Spring).Flat(1).Kind(Floor).Gap(2).Drop(-0.5).GemAt(1.5, 2).Flat(4)
	b.Turn(PlusY).Gems(3, 6, 2).Waves(8, -2, 0.4, 2)
	return Level{Name: "Spring Fling", Subtitle: "Boing!", Theme: "candy",
		Music: Music{Seed: 1010, Tempo: 150, Root: 65, Scale: "major", Style: "bounce"}}, b
}

// 11 — banked turns and half pipes.
func level11() (Level, *Builder) {
	b := NewBuilder(0, 0, PlusX, 5, 40)
	b.Gems(3, 10, 4).Bank(12, -4, 1)
	b.Turn(PlusY).Gems(3, 10, 1).Bank(12, -4, -1)
	b.Checkpoint()
	b.Turn(PlusX).HalfPipe(14, -5, 1.5)
	b.Steelie(6, 2.5, 6, 2)
	b.Turn(PlusY).Gems(3, 10, 2.5).HalfPipe(10, -3, 1.5)
	b.Flat(2)
	return Level{Name: "Half-Pipe Heaven", Subtitle: "Surf the curve", Theme: "ocean",
		Music: Music{Seed: 1111, Tempo: 116, Root: 62, Scale: "dorian", Style: "chill"}}, b
}

// 12 — vortices next to holes.
func level12() (Level, *Builder) {
	b := NewBuilder(0, 0, PlusY, 6, 40)
	b.Slope(4, -1)
	b.Vacuum(4, 1.5, 6, 0).Vacuum(8, 4.5, 6, 1)
	b.Flat(11).Hole(-8, -6, 0, 3).Hole(-4, -2, 3, 6)
	b.GemAt(-9.5, 5).GemAt(-5.5, 0.6)
	b.Checkpoint()
	b.Turn(PlusX).Slope(6, -2)
	b.Vacuum(5, 3, 8, 2)
	b.Flat(10).Hole(-6, -4, 2, 4)
	b.GemAt(-8, 1).GemAt(-2, 5)
	b.Turn(PlusY).Slope(8, -3).Flat(2)
	return Level{Name: "Vortex", Subtitle: "Feel the pull", Theme: "cosmic",
		Music: Music{Seed: 1212, Tempo: 92, Root: 49, Scale: "phrygian", Style: "spooky"}}, b
}

// 13 — swooping birds.
func level13() (Level, *Builder) {
	b := NewBuilder(0, 0, PlusX, 5, 40)
	b.Slope(6, -2)
	b.Bird(2, -1, 8, 6, 3, 0)
	b.Gems(3, 10, 2.5).Waves(12, -3, 0.4, 2)
	b.Turn(PlusY)
	b.Bird(1, 6, 10, -1, 3.5, 2).Muncher(4, 0.5, 4, 4.5, 2, 1)
	b.Slope(12, -4)
	b.Checkpoint()
	b.Turn(PlusX).Center(3).Gems(3, 9, 1.5).Slope(10, -3)
	b.Bird(0, -1, 6, 4, 4, 3)
	b.Turn(PlusY).Center(5).Flat(4)
	return Level{Name: "Birds of Prey", Subtitle: "Keep your head down", Theme: "desert",
		Music: Music{Seed: 1313, Tempo: 110, Root: 56, Scale: "harmonic", Style: "epic"}}, b
}

// 14 — ramp jumps over gaps.
func level14() (Level, *Builder) {
	b := NewBuilder(0, 0, PlusY, 4, 40)
	b.Curve(6, -3).Kicker().Gap(1).Drop(-1).GemAt(1.5, 2).Flat(3)
	b.Curve(5, -2).Kicker().Gap(1).Drop(-1).Flat(3)
	b.Checkpoint()
	b.Turn(PlusX).Curve(6, -3).Kicker().Gap(2).Drop(-1.5).GemAt(1.5, 2).Flat(4)
	b.Turn(PlusY).Center(2).Curve(6, -2.5).Kicker().Gap(1).Drop(-1).Center(4).GemAt(1.5, 2).Flat(3)
	b.Slope(5, -1.5)
	return Level{Name: "Leap of Faith", Subtitle: "Speed is your friend", Theme: "sunset",
		Music: Music{Seed: 1414, Tempo: 138, Root: 58, Scale: "mixolydian", Style: "drive"}}, b
}

// 15 — a big spiral around a central tower.
func level15() (Level, *Builder) {
	b := NewBuilder(0, 0, PlusX, 3, 40)
	b.Slope(6, -1.5)
	b.Turn(PlusY).GemAt(3, 1.5).Slope(6, -1.5)
	b.Turn(MinusX).GemAt(4, 1.5).Slope(9, -1.5)
	b.Checkpoint()
	b.Turn(MinusY).GemAt(5, 1.5).Slope(12, -2)
	b.Turn(PlusX).GemAt(6, 1.5).Slope(15, -2)
	b.Steelie(4, 1.5, 6, 3)
	b.Turn(PlusY).Slope(18, -3)
	b.Checkpoint()
	b.Turn(MinusX).GemAt(6, 1.5).Slope(8, -1.5)
	b.Muncher(2, 0.5, 2, 2.5, 1.5, 1)
	return Level{Name: "The Spiral", Subtitle: "Round and round", Theme: "gold",
		Music: Music{Seed: 1515, Tempo: 124, Root: 61, Scale: "lydian", Style: "waltz"}}, b
}

// 16 — ridges and sticky mud.
func level16() (Level, *Builder) {
	b := NewBuilder(0, 0, PlusX, 3, 40)
	b.Gems(3, 9, 1.5).Ridge(10, -3, 0.9)
	b.Turn(PlusY).Width(5, -1).Kind(Sticky).Slope(6, -2).Kind(Floor)
	b.Center(3).Ridge(10, -3, 1)
	b.Checkpoint()
	b.Turn(PlusX).Kind(Sticky).Flat(3).Kind(Floor).Center(1).Slope(6, -2).Center(3)
	b.Gems(2, 6, 1.5).Ridge(8, -2, 0.8)
	b.Turn(PlusY).Center(5).Muncher(1, 0.5, 5, 4.5, 2, 2).Slope(6, -2).Flat(2)
	return Level{Name: "Ridge Runner", Subtitle: "Balance on the edge", Theme: "lava",
		Music: Music{Seed: 1616, Tempo: 146, Root: 51, Scale: "blues", Style: "funk"}}, b
}

// 17 — the gauntlet: acid, munchers and steelies.
func level17() (Level, *Builder) {
	b := NewBuilder(0, 0, PlusY, 5, 40)
	b.Slope(6, -2)
	b.Muncher(1, 0.5, 1, 4.5, 2.2, 0).Muncher(5, 4.5, 5, 0.5, 2.2, 2)
	b.Flat(8).Paint(-6, -5, 1, 4, Acid).Paint(-2, -1, 0, 2, Acid).Paint(-2, -1, 3, 5, Acid)
	b.GemAt(-4, 2.5)
	b.Checkpoint()
	b.Turn(PlusX).Steelie(4, 2.5, 6.5, 0).Steelie(8, 1, 7, 3)
	b.Gems(3, 10, 2.5).HalfPipe(12, -4, 1)
	b.Turn(PlusY).Center(3).Slope(8, -3)
	b.Checkpoint()
	b.Turn(PlusX).Center(5).Flat(8).Paint(-7, -6, 0, 3, Acid).Paint(-4, -3, 2, 5, Acid)
	b.Bird(-8, -1, 0, 6, 4, 2)
	b.Flat(2)
	return Level{Name: "The Gauntlet", Subtitle: "Everything wants you", Theme: "toxic",
		Music: Music{Seed: 1717, Tempo: 152, Root: 48, Scale: "minor", Style: "epic"}}, b
}

// 18 — a staircase of drops onto small landings.
func level18() (Level, *Builder) {
	b := NewBuilder(0, 0, PlusX, 4, 46)
	for i := 0; i < 4; i++ {
		b.Flat(2).Drop(-1.5).GemAt(0.5, 2)
	}
	b.Flat(2)
	b.Checkpoint()
	b.Turn(PlusY).Center(2)
	for i := 0; i < 4; i++ {
		b.Flat(2).Drop(-1.5)
	}
	b.Center(4).GemAt(1, 2).Flat(3)
	b.Turn(PlusX).Curve(8, -4).Kicker().Gap(1).Drop(-1).Flat(3)
	b.Checkpoint()
	b.Turn(PlusY).Center(2).Flat(2).Drop(-1).Flat(2).Width(2, 1).Flat(2).Drop(-1).Width(4, -1).Flat(3)
	return Level{Name: "Freefall", Subtitle: "Mind the glass", Theme: "sky",
		Music: Music{Seed: 1818, Tempo: 118, Root: 63, Scale: "major", Style: "epic"}}, b
}

// 19 — chaos factory: ice, conveyors, vortex, birds.
func level19() (Level, *Builder) {
	b := NewBuilder(0, 0, PlusY, 6, 40)
	b.Kind(Conveyor(PlusY)).Slope(4, -1).Kind(Ice).Flat(8).Kind(Floor)
	b.Hole(-6, -4, 0, 2).Hole(-3, -1, 4, 6)
	b.Vacuum(-5, 1, 7, 2)
	b.GemAt(-7, 5).GemAt(-2, 1)
	b.Checkpoint()
	b.Turn(PlusX).Kind(Conveyor(MinusY)).Flat(6).Kind(Floor)
	b.Bird(-6, 7, 0, -1, 4, 1)
	b.Center(2).Slope(6, -2).Center(6)
	b.Turn(PlusY).Kind(Ice).Bank(10, -3, 0.35).Kind(Floor)
	b.Steelie(-5, 3, 7, 2)
	b.Checkpoint()
	b.Turn(PlusX).Flat(8).Block(-7, -6, 0, 2, 1.5, Pillar).Block(-5, -4, 3, 5, 1.5, Pillar).Block(-3, -2, 1, 3, 1.5, Pillar)
	b.Paint(-8, -1, 5, 6, Acid).GemAt(-4.5, 1)
	b.Flat(2)
	return Level{Name: "Chaos Factory", Subtitle: "Out of control", Theme: "factory",
		Music: Music{Seed: 1919, Tempo: 160, Root: 54, Scale: "phrygian", Style: "chip"}}, b
}

// 20 — narrow paths across a lake of lava.
func level20() (Level, *Builder) {
	b := NewBuilder(0, 0, PlusX, 7, 36)
	b.Kind(Acid).Flat(12).Kind(Floor)
	// a winding safe path through the lava
	b.Paint(-12, -9, 3, 4, Floor).Paint(-9, -8, 1, 4, Floor).Paint(-8, -5, 1, 2, Floor).Paint(-5, -4, 1, 6, Floor).Paint(-4, -1, 5, 6, Floor).Paint(-1, 0, 2, 6, Floor)
	b.GemAt(-8.5, 1.5).GemAt(-4.5, 3.5).GemAt(-2.5, 5.5)
	b.Center(3).Checkpoint()
	b.Turn(PlusY).Width(7, 0).Kind(Acid).Flat(10).Kind(Floor)
	b.Paint(-10, -6, 1, 2, Floor).Paint(-7, -6, 1, 6, Floor).Paint(-6, -2, 5, 6, Floor).Paint(-3, -2, 2, 6, Floor).Paint(-2, 0, 2, 3, Floor)
	b.Muncher(-6.5, 1.5, -6.5, 5.5, 1.6, 2)
	b.GemAt(-6.5, 3.5)
	b.Center(3).Flat(2)
	b.Checkpoint()
	b.Turn(PlusX).Slope(6, -2).Center(5).Kind(Sticky).Flat(3).Kind(Floor)
	return Level{Name: "Lava Lake", Subtitle: "The floor is lava", Theme: "lava",
		Music: Music{Seed: 2020, Tempo: 134, Root: 47, Scale: "harmonic", Style: "spooky"}}, b
}

// 21 — the silly race: uphill all the way, conveyors help.
func level21() (Level, *Builder) {
	b := NewBuilder(0, 0, MinusX, 5, 20)
	b.Gems(3, 8, 2.5).Slope(10, 2)
	b.Turn(MinusY).Kind(Conveyor(MinusY)).Slope(8, 2).Kind(Floor)
	b.Checkpoint()
	b.Turn(MinusX).Gems(3, 10, 2.5).Waves(10, 2, 0.3, 2)
	b.Muncher(2, 0.5, 2, 4.5, 1.6, 2)
	b.Turn(MinusY).Center(3).Kind(Conveyor(MinusY)).Slope(10, 3).Kind(Floor)
	b.Center(5).Flat(2)
	return Level{Name: "Silly Race", Subtitle: "Everything is backwards", Theme: "candy",
		Music: Music{Seed: 2121, Tempo: 170, Root: 66, Scale: "major", Style: "bounce"}}, b
}

// 22 — the ultimate course: a bit of everything.
func level22() (Level, *Builder) {
	b := NewBuilder(0, 0, PlusX, 4, 50)
	b.Curve(8, -4).Center(2).Slope(6, -2).Center(4)
	b.GemAt(-3, 1)
	b.Turn(PlusY).Kind(Ice).Bank(10, -3, 0.8).Kind(Floor)
	b.Steelie(-4, 2, 7.5, 1)
	b.Checkpoint()
	b.Turn(PlusX).Width(6, -1).Flat(8).Paint(-7, -6, 0, 3, Acid).Paint(-4, -3, 3, 6, Acid).Hole(-2, -1, 0, 2)
	b.Muncher(-8, 0.5, -1, 5.5, 2.2, 0)
	b.GemAt(-5, 5)
	b.Center(4).Kind(Spring).Flat(1).Kind(Floor).Gap(2).Drop(-0.5).Flat(3)
	b.Checkpoint()
	b.Turn(PlusY).Center(2).HalfPipe(8, -3, 0.5).Center(4)
	b.Vacuum(3, 3.5, 7, 1)
	b.Flat(6).Hole(-4, -2, 0, 2)
	b.Bird(-6, 5, 0, -1, 4.5, 2)
	b.Checkpoint()
	b.Turn(PlusX).Kind(Conveyor(MinusX)).Flat(4).Kind(Floor)
	for i := 0; i < 3; i++ {
		b.Flat(2).Drop(-1.2)
	}
	b.GemAt(0.5, 2).Curve(6, -3).Kicker().Gap(1).Drop(-0.8)
	b.Flat(2)
	return Level{Name: "The Ultimate", Subtitle: "Only legends finish", Theme: "neon",
		Music: Music{Seed: 2222, Tempo: 148, Root: 52, Scale: "minor", Style: "epic"}}, b
}

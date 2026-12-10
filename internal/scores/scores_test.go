package scores

import (
	"errors"
	"testing"
)

func TestSubmitAndPersist(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir, 3)
	if err != nil {
		t.Fatal(err)
	}
	for i, sc := range []int{500, 1500, 1000, 200} {
		rank, _, err := s.Submit(Submission{Name: "  Ada <b>  Lovelace ", Score: sc, Level: 2, Levels: 1, Gems: 1, Time: 60, Difficulty: "normal"})
		if err != nil {
			t.Fatal(err)
		}
		if i == 3 && rank != 0 {
			t.Errorf("200 should not enter a full list, got rank %d", rank)
		}
	}
	l := s.List("normal")
	if len(l) != 3 || l[0].Score != 1500 || l[2].Score != 500 || l[0].Name != "Ada b Lovelace" {
		t.Fatalf("bad list %+v", l)
	}
	s2, err := Open(dir, 3)
	if err != nil {
		t.Fatal(err)
	}
	if len(s2.List("normal")) != 3 {
		t.Fatal("not persisted")
	}
	if s2.Qualifies("normal", 400) || !s2.Qualifies("normal", 600) || !s2.Qualifies("hard", 1) {
		t.Fatal("qualifies wrong")
	}
}

func TestValidate(t *testing.T) {
	ok := Submission{Name: "x", Score: 100, Level: 1, Levels: 0, Gems: 0, Time: 10, Difficulty: "easy"}
	if _, err := Validate(ok); err != nil {
		t.Fatal(err)
	}
	bad := []Submission{
		{Name: "", Score: 1, Level: 1, Time: 1, Difficulty: "easy"},
		{Name: "x", Score: 1, Level: 1, Time: 1, Difficulty: "medium"},
		{Name: "x", Score: 1, Level: 99, Time: 1, Difficulty: "easy"},
		{Name: "x", Score: 1, Level: 5, Levels: 1, Time: 100, Difficulty: "easy"},
	}
	for _, b := range bad {
		if _, err := Validate(b); !errors.Is(err, ErrInvalid) {
			t.Errorf("%+v: want ErrInvalid, got %v", b, err)
		}
	}
	if _, err := Validate(Submission{Name: "x", Score: 99999999, Level: 1, Time: 10, Difficulty: "easy"}); !errors.Is(err, ErrImplausible) {
		t.Errorf("want implausible, got %v", err)
	}
	if _, err := Validate(Submission{Name: "x", Score: 100, Level: 11, Levels: 10, Time: 5, Difficulty: "easy"}); !errors.Is(err, ErrImplausible) {
		t.Errorf("too fast: want implausible, got %v", err)
	}
}

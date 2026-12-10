//go:build linux && !amd64 && !arm64

package sandbox

import "errors"

// applySeccomp is not implemented on architectures other than amd64/arm64.
func applySeccomp() (int, error) {
	return 0, errors.New("filter not implemented for this architecture")
}

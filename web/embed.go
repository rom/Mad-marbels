// Package web embeds the browser client of Mad Marbles.
package web

import "embed"

// Files is the browser client: index.html, css/, js/, fonts/, img/.
//
//go:embed index.html manifest.webmanifest favicon.svg css js fonts
var Files embed.FS

package main

import "regexp"

var percentName = regexp.MustCompile(`%([^%]+)%`)

// expandPercent fills in each %NAME% as Windows does, and leaves one it has no
// value for as it was written.
func expandPercent(s string, lookup func(string) (string, bool)) string {
	return percentName.ReplaceAllStringFunc(s, func(match string) string {
		if value, ok := lookup(match[1 : len(match)-1]); ok {
			return value
		}

		return match
	})
}

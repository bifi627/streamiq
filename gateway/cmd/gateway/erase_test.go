package main

import (
	"errors"
	"slices"
	"testing"
	"testing/synctest"

	"streamiq/protocol"
)

// The broker's erase runs every store, then answers erased; a store that fails leaves it
// unanswered (the broker asks again); anything else goes to the sessions.
func TestEraserAnswersOnceEveryStoreErased(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var passed, ran []string
		var sent []any
		next := func(raw []byte, _ func(any)) { passed = append(passed, string(raw)) }
		send := func(v any) { sent = append(sent, v) }
		failing := true
		h := eraser(next,
			func(u string) error { ran = append(ran, "views "+u); return nil },
			func(u string) error {
				ran = append(ran, "viewer "+u)
				if failing {
					return errors.New("jellyfin down")
				}
				return nil
			})

		h([]byte(`{"type":"erase","user":"u1"}`), send)
		synctest.Wait()
		if len(sent) != 0 || !slices.Equal(ran, []string{"views u1", "viewer u1"}) {
			t.Fatalf("after a failure: answered %v, ran %v", sent, ran)
		}
		failing = false
		h([]byte(`{"type":"erase","user":"u1"}`), send)
		synctest.Wait()
		if len(sent) != 1 || sent[0] != (protocol.Erase{Type: "erased", User: "u1"}) {
			t.Fatalf("answered %v", sent)
		}
		h([]byte(`{"type":"offer","session":"s"}`), send)
		h([]byte(`{"type":"erase"}`), send)
		if len(passed) != 2 {
			t.Fatalf("to the sessions: %q", passed)
		}
	})
}

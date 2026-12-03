package main

import (
	"encoding/json"
	"errors"
	"log/slog"

	"streamiq/protocol"
)

// eraser handles the broker's erase: every store drops that user, then the
// gateway answers erased; a failure leaves it to the broker's next ask. Everything else
// goes to next. Off the read loop: a Jellyfin call may take a while.
func eraser(next func([]byte, func(any)), stores ...func(user string) error) func([]byte, func(any)) {
	return func(raw []byte, send func(any)) {
		var e protocol.Erase
		if json.Unmarshal(raw, &e) != nil || e.Type != "erase" || e.User == "" {
			next(raw, send)
			return
		}
		go func() {
			var errs []error
			for _, erase := range stores {
				errs = append(errs, erase(e.User))
			}
			if err := errors.Join(errs...); err != nil {
				slog.Warn("gateway: a deleted account's data not erased yet", "user", e.User, "err", err)
				return
			}
			slog.Info("gateway: erased a deleted account's data", "user", e.User)
			send(protocol.Erase{Type: "erased", User: e.User})
		}()
	}
}

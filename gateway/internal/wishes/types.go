package wishes

import "time"

// The bodies of the wish endpoints (docs/protocol.md, "Wishes"), types only:
// scripts/gen-types.sh makes the web app's TypeScript from this file.

// WishesPath is GET (every wish, newest first) and POST (a new one);
// WishesPath/{id} PUT sets a wish's state (admin), DELETE removes it.
const WishesPath = "/streamiq/wishes"

// MaxText and MaxNote bound a wish's text (1–MaxText characters after trimming)
// and an admin's note (at most MaxNote); a gateway holds at most MaxWishes.
const (
	MaxText   = 200
	MaxNote   = 200
	MaxWishes = 500
)

// A wish's states: open until an admin closes it as done or declined (or reopens it).
const (
	Open     = "open"
	Done     = "done"
	Declined = "declined"
)

// Wish is one row of GET WishesPath. userId is the requester's users.id, never a name.
type Wish struct {
	ID        string     `json:"id"`
	Text      string     `json:"text"`
	UserID    string     `json:"userId"`
	CreatedAt time.Time  `json:"createdAt"`
	State     string     `json:"state"`
	ClosedAt  *time.Time `json:"closedAt,omitempty"`
	Note      string     `json:"note,omitempty"`
}

// AddWish is the body of POST WishesPath.
type AddWish struct {
	Text string `json:"text"`
}

// SetWish is the body of PUT WishesPath/{id}; the note is kept only on a closed wish.
type SetWish struct {
	State string `json:"state"`
	Note  string `json:"note,omitempty"`
}

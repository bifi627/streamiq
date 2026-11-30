package history

import "time"

// HealthPath is the gateway API's health history (any household member).
const HealthPath = "/streamiq/health"

// HealthRow is one recorded health row as GET /streamiq/health answers it. Null = not measured.
type HealthRow struct {
	At                time.Time `json:"at"`
	JellyfinReachable *bool     `json:"jellyfinReachable"`
	JellyfinVersion   *string   `json:"jellyfinVersion"`
	GatewayVersion    *string   `json:"gatewayVersion"`
	Tunnels           *int      `json:"tunnels"`
	Transcodes        *int      `json:"transcodes"`
	CPU               *float64  `json:"cpu"`
	Memory            *float64  `json:"memory"`
}

// TunnelsPath is the tunnel history; ?scope=household: every member's (admin only).
const TunnelsPath = "/streamiq/tunnels"

// SummaryPath is the per-user summary of the tunnel history (admin only).
const SummaryPath = "/streamiq/tunnels/summary"

// Tunnel is one ended tunnel to this gateway, a line of the history and a row of
// GET /streamiq/tunnels.
type Tunnel struct {
	ID string `json:"id"` // the broker session
	// GatewayID: the enrollment that wrote it; a re-enrolled gateway (maybe another
	// household) answers none of its earlier lines.
	GatewayID string    `json:"gatewayId"`
	CreatedAt time.Time `json:"createdAt"`
	EndedAt   time.Time `json:"endedAt"`
	// UserID: stored on every line, answered in the household scope only.
	UserID         string  `json:"userId,omitempty"`
	Relay          bool    `json:"relay"`
	IPv6           bool    `json:"ipv6"`
	BytesSent      uint64  `json:"bytesSent"`
	BytesReceived  uint64  `json:"bytesReceived"`
	ThroughputKbps *int    `json:"throughputKbps"` // null = none measured
	Failure        *string `json:"failure"`        // null = it came up and passed auth
	Use            *string `json:"use"`            // null = no request served
	ActiveMs       *int64  `json:"activeMs"`       // null = no request served
}

// Summary is a row of GET /streamiq/tunnels/summary: one user's last TunnelDays.
type Summary struct {
	UserID  string `json:"userId"`
	Tunnels int    `json:"tunnels"`
	// Hidden: management or diagnostics that didn't fail, the rows Activity hides by default.
	Hidden int `json:"hidden"`
	Failed int `json:"failed"`
	// RelayedBytes: both directions of every relayed tunnel, whatever its use: what the relay costs.
	RelayedBytes uint64 `json:"relayedBytes"`
}

// ViewsPath is the watch history: POST records a view, GET answers the session user's own.
const ViewsPath = "/streamiq/views"

// View is one playback that really played (the browser decides), a line of the watch
// history and a row of GET /streamiq/views.
type View struct {
	ItemID string    `json:"itemId"` // the Jellyfin item
	At     time.Time `json:"at"`     // when the gateway recorded it
	// UserID: stored on every line, never answered.
	UserID string `json:"userId,omitempty" tstype:"-"`
}

// AddView is the body of POST /streamiq/views.
type AddView struct {
	ItemID string `json:"itemId"`
}

// ReportsPath is the problem reports: POST sends one; GET lists the session user's own,
// ?scope=household every member's (admin only), without their bodies; ?id= answers one whole.
const ReportsPath = "/streamiq/reports"

// AddReport is the body of POST /streamiq/reports.
type AddReport struct {
	Kind string `json:"kind" tstype:"'playback' | 'diagnostics'"`
	Text string `json:"text"` // the browser's report, stored unparsed
}

// Report is one problem report a browser sent, as stored and as GET /streamiq/reports?id=
// answers it: its text plus the gateway's side when it arrived. The list answers it
// without Text and Log.
type Report struct {
	ID        string    `json:"id"`
	GatewayID string    `json:"gatewayId"` // the enrollment that stored it, as on a tunnel line
	At        time.Time `json:"at"`
	// UserID: stored on every report, answered in the household scope only.
	UserID         string    `json:"userId,omitempty"`
	Device         string    `json:"device"`    // the client's pairing name when it sent it
	DeviceKey      string    `json:"deviceKey"` // the client key fp
	Tunnel         string    `json:"tunnel"`    // the broker session it arrived on
	Route          string    `json:"route"            tstype:"'relay' | 'lan' | 'direct' | ''"`
	Kind           string    `json:"kind"             tstype:"'playback' | 'diagnostics'"`
	GatewayVersion string    `json:"gatewayVersion"`
	Health         HealthRow `json:"health"` // sampled when the report arrived, not a stored row
	Text           string    `json:"text,omitempty"`
	// Log: the gateway's JSON log lines of the 5 minutes before it arrived, of this
	// device's tunnels and of none (recentlog). Stored on every report, answered to an
	// admin only: error lines name LAN addresses.
	Log []string `json:"log,omitempty"`
	// TextBytes and LogLines: the sizes of Text and of the Log this session may read,
	// answered only (not stored).
	TextBytes int `json:"textBytes,omitempty"`
	LogLines  int `json:"logLines,omitempty"`
}

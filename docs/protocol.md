# StreamIQ signaling protocol

This file is the contract: onboarding, broker, pairing, tunnel. The broker's messages on
both sockets (`/api/gateways/ws`, `/api/broker/ws`) are Go types in `protocol/` (#727):
the gateway and the Go API (the broker; `gateways` for `MinGatewayProtocol`) use them, the web app's TypeScript
is generated from them (`bash scripts/gen-types.sh` → `frontend/src/generated/`). The
gateway ↔ browser contracts are Go types in the gateway slice that serves them, one
types-only file each, generated the same way (#801): the `auth` channel
(`gateway/internal/sessions/messages.go`, "Pairing") and the gateway API's bodies
("Gateway API"). The tunnel framing is hand-mirrored in Go (`gateway/internal/tunnel`)
and TS (`frontend/src/shared/tunnel.ts`).

**Paths.** Every API endpoint is under `/api` (#120); the rest of the path space
belongs to the SPA's client routes (prod serves `index.html` for them, unknown
`/api/*` paths are 404). `/healthz` stays at the root. `STREAMIQ_API_URL` is the
origin only; clients append `/api/…` themselves.

## Gateway onboarding

Fingerprints everywhere use the form `sha-256 AA:BB:…` (32 upper-case hex
pairs, SHA-256 over the DER bytes: a DTLS certificate, or a key's SPKI).

**`POST /api/gateways/enrollment-tokens`** (Firebase Bearer, household admin; a
member gets `403`) →
`{ token, expiresAt, installCommand, installCommandPowershell, enrollCommand, enrollCommandPowershell }`
(the installer, or `gateway enroll --api … -- <token>` for a binary already there). Token is
random 128 bit, single-use, 15 min; the API stores only its SHA-256.

**`POST /api/gateways/enroll`** (no auth — the token is the auth)
```json
{ "token": "…", "name": "nas" }
```
→ `200 { "gatewayId": "<uuid>", "credential": "…" }` (credential: 256 bit,
shown once, the API keeps its SHA-256) · `400` no token ·
`401` token unknown, expired, or used. A gateway before protocol 3 also sends a
`fingerprint`: ignored (the API keeps no pin, #427).

**`GET /api/gateways/ws`** — gateway control WebSocket, `Authorization: Bearer
<credential>` (`401` before upgrade if unknown or revoked). Gateway → API, one JSON text
frame on connect and every 30 s:
```json
{ "type": "heartbeat", "lanUrl": "http://192.168.1.20:8097", "version": "1.4.0", "update": "1.5.0", "protocol": 3, "name": "Living room NAS", "relayOff": true }
```
Liveness plus what the gateway owns and the API mirrors (#140, #310, #785); a gateway sends one
early, right after its name or relay setting changes, not just every 30 s.
**Erase (#1132).** API → gateway, after each accepted heartbeat (so on connect too), one
`{"type":"erase","user":"<users.id>"}` per account deleted while the gateway was in its
household, until the gateway answers `{"type":"erased","user":"<users.id>"}` once it has
ended that user's open sessions (their tunnel lines written) and that user's watch history, problem reports, wishes and own Jellyfin viewer are gone and their
`userId` is blanked on its tunnel lines. Only that gateway's own erasures are deleted by
its answer. An older gateway ignores `erase` (the API keeps asking); the protocol number
stays (nothing breaks either way round).
An older gateway also sends `telemetry` and, at `full`, `health` (#422): the API ignores
both (#783). The box's health stays in the gateway's own history (`GET /streamiq/health`).
The API also sets `last_seen_at = now`, `lan_url` (http/https only,
else null), `version` (≤ 40 chars, else null; `"dev"` for source builds) and
`update` (newer release version, absent = up to date; ≤ 40 chars, else null) and
`protocol` (below), and `name` (#310: trimmed, cut to 100 UTF-16 units, never inside a
surrogate pair; missing, blank or with a control character = the stored name stays), and
`relay_off` from `relayOff` (#785: `true` = direct connections only; missing, an older
gateway, or not a boolean = relay on), and ignores any other field. The gateway owns
its name; the API never writes it after enrollment. `GET /api/gateways` returns `online`, `lastSeenAt`, `lanUrl`,
`version`, `update`, `upgradeRequired` and `relayOff`; everything richer comes from the gateway itself over the
tunnel (`GET /streamiq/status`, below), so an unpaired browser sees only these.

**Protocol version (#176).** `protocol` is an integer, the version of this gateway ↔ API
protocol (currently **3**: 2 added a `tunnel` report, #390, which gateways no longer send since #783; 3 is the identity-key `challenge` of the auth channel, #427, which browsers require; Go `onboarding.Protocol`). A breaking change bumps it. The API
has one minimum (`protocol.MinGatewayProtocol`, currently **3**: browsers need the identity-key
proof, so #427 raised it with the gateway release); raising it is a deliberate step,
since every gateway below it stops working until its owner updates. A first heartbeat
below the minimum, or without `protocol`, gets `1008 "upgrade required"`; the API
records the version, `GET /api/gateways` reports `upgradeRequired: true`, and the
broker never routes a session to that socket. The gateway logs "rerun the install
command" and retries every 10 minutes. No negotiation: one version at a time.
**Release order** when raising the minimum: release the gateway that sends the new
version first (the installers fetch the latest release; the old API ignores the
new value), deploy the API after. Separate PRs: merging the gateway one releases it
(#274), the API one (it edits `protocol.MinGatewayProtocol`, a gateway build input: `[skip release]` in its title, or it releases a gateway too) follows once that release is out. API first = every gateway refused, and rerunning the
installer reinstalls the old release.

**Households (#189).** A user can belong to several households (tenants). Every
Firebase-authenticated HTTP request acts in one: `X-StreamIQ-Household: <tenant id>`
names it, else the user's oldest membership. The API uses it only after finding
the user's own membership in it; a household the user isn't a member of, one that
doesn't exist, or a malformed id → `404` with header `X-StreamIQ-Not-Member: 1` (exposed
to CORS) before the endpoint runs, the same answer in all three cases (an endpoint's own
`404` never carries that header). `GET /api/me`
returns `{userId, tenantId, memberships:[{id, name, role, members}]}` (oldest first; `tenantId`
= the household this request acts in; `role` = `admin` | `member`; `members` = everyone in
that household, the caller included). `DELETE /api/me` → `204` deletes the caller's
account (Firebase too) and every household they were the last member of; `409` when
they are the only admin of a household that has other members. Every gateway of a
household they stay in until the end then gets `{"type":"erase","user":"<users.id>"}`
on `/api/gateways/ws` (below).
The web app stores the household it acts in per device (`localStorage`
`streamiq.household`, set on joining one) and sends it on every request; once `/me`
is in, it sends that household even when it's the default. A `404` with
`X-StreamIQ-Not-Member` on any request clears the choice and reloads into the default household with a notice (#210).
**No household (#387).** Sign-up makes none: a user may have zero memberships. Such a
user gets `200` from `GET /api/me` (`tenantId: null`, `memberships: []`), the invite
`preview`/`accept` and `POST /api/households` → `{householdId}` (any signed-in user,
creates a household with the caller as its admin); every other Firebase-authenticated
endpoint answers the not-a-member `404` above, and the broker closes their socket
(`1008`, "no household") before `ready`, so no TURN credential either.

**Invites (#191).** Household admin (a member gets `403`): `POST /api/invites` →
`{id, token, expiresAt}` (single use, 7 days; only the SHA-256 hash is stored, the
token is shown once); `GET /api/invites` → pending ones `[{id, createdAt, expiresAt}]`;
`DELETE /api/invites/{id}` → `204` (revoke = row deleted; another household's → `404`).
Any signed-in user, token in the body (the link is `/join#<token>`: the fragment
never reaches a server log): `POST /api/invites/preview {token}` →
`{householdId, name, member}` (`name` = the household's, else "<inviter>'s household"
from Firebase, nothing stored); `POST /api/invites/accept {token}` → `{householdId}`,
the caller becomes a `member` of the invite's household and nothing else changes.
Already a member: both answer `200` without spending the invite. Unknown, expired,
used or revoked: `404`, all alike.

**Members (#192).** Any member: `GET /api/members` →
`[{userId, name, email?, role, joinedAt}]` of the request's household (looked up in
Firebase per call, nothing stored): `name` = the alias (Firebase `displayName`, set by the
web app, #388), else the email, `null` when unknown; `email` only on the caller's own row;
`DELETE /api/members/{own userId}` → `204` (leave). Household admin (a member gets
`403`): `DELETE /api/members/{userId}` → `204` (remove);
`PUT /api/members/{userId}/role {role}` → `204` (`admin` | `member`). Removing a user also deletes their
pending invites in that household. A user outside
the household → `404`. Anything that would leave the household without an admin →
`409`, no body (the web app has the text). A gone membership ends access on the next request or broker `offer`
(open sessions run to their end). A user left without any household stays without one
(#387).

**`DELETE /api/gateways/{id}`** (Firebase Bearer, household admin; a member gets
`403`) → `204`: revokes the gateway's
credential (row kept, hidden from `GET /api/gateways`; its relay usage stays). The
broker closes its control socket (`1008 "revoked"`) and every browser session
through it (`1008 "gateway revoked"`). Another tenant's or an already revoked
gateway → `404`. A gateway that authenticated just before the revoke is closed
at its next heartbeat. Re-adding the box = re-enroll (`docs/install.md`).

**Rate limits.** `/api/broker/ws`, `/api/gateways/ws`, `/api/gateways/enroll` and
`POST /api/gateways/enrollment-tokens` share a budget of 120 per client IP per minute;
the `POST`s that create an invite or a household share another 120. Over either → `429`
(for a socket: the upgrade is refused). A flood shield, not a per-user quota: a
household needs a handful per minute, and the headroom keeps many users behind
one shared IP (carrier NAT, office) clear of it. On an open socket, a message past its token
bucket (browser: burst 50, 10/s; gateway: burst 200, 50/s) closes it with
`1008 "rate limited"`. A browser socket must send `auth` within 10 s.
`GET /api/gateways` reports `online` = last heartbeat within 90 s. The same socket
carries the gateway's half of the broker (below).

## Broker

Tenant-scoped signaling. One JSON object per WebSocket text frame. The browser
socket picks no household: the `offer`'s gateway decides it, and the broker checks
the signed-in user's membership in *that gateway's* household (any household the
browser names, as a header or a field, is ignored). The broker
relays SDP/ICE; it can't make either side trust the other (pins + pairing do).

**`GET /api/broker/ws`** — browser socket, **one socket = one session to one gateway**.
Closing it ends the session (broker sends the gateway `bye`).
The broker closes it as `1008 "gateway gone"` when the gateway socket that took
this session's offer closes (restart, update): the session is dead even if ICE
hasn't noticed yet, and the client closes its pc (#172). A control-socket drop the
gateway survives ends it too: rare, and the next open makes a fresh session. Not
while the API stops: then every socket just drops, without a close reason.
Every close reason the broker gives this socket is a `Close*` constant in
`protocol/` (generated for the web app, which maps each to what the user can do).

| direction | message |
|---|---|
| browser → broker | `{type:"auth", token:"<Firebase ID token>", gatewayId}` — first frame (not a query param: keeps it out of logs), within 10 s. `gatewayId` = the gateway this session's offer goes to: `ready` carries TURN only when it is a gateway of the user's households that isn't revoked and has its relay on, online or not (else STUN only, alike for an unknown or foreign gateway: no existence oracle), and an offer to another gateway gets "gateway offline or unknown" (#784). Without it (a web app from before): STUN only. Each failure closes `1008` with a reason: a first frame that isn't auth (or isn't a JSON object, or is over 8 KB) → "auth first"; nothing within 10 s → "auth timeout"; bad token → "unauthorized" (#555); the check failing on our side (a database error) → "server error" (#841), which the web app offers to retry. |
| broker → browser | `{type:"ready", iceServers, relayOff?}` — this session's ICE servers (below); `relayOff: true` = the named gateway allows direct connections only (#785), so STUN only |
| browser → broker | `{type:"offer", gatewayId, sdp}` — browser is the offerer |
| broker → browser | `{type:"error", error:"gateway offline or unknown"}` — also for a gateway of a household the user isn't a member of (no existence oracle) |
| broker → browser | `{type:"error", error:"gateway busy"}` — relayed from the gateway: it refused the offer ("Limits before auth" below); a retry may get through |
| browser → broker | `{type:"ice", candidate}` |
| broker → browser | `{type:"answer", sdp}` · `{type:"ice", candidate}` |
| browser → broker | `{type:"ping"}` — every 25 s while the socket is open, ignored by the broker: keeps an idle session's socket from being dropped by a proxy (#178, #180) |

**Gateway side** (on `/api/gateways/ws`): broker → gateway `{type:"offer", session, user, role, sdp}`,
`{type:"ice", session, candidate}`, `{type:"bye", session}`; gateway → broker
`{type:"answer"|"ice", session, …}`, `{type:"error", session, error}` (the offer
refused, "Limits before auth" below: the broker relays it to that browser as its
`error` frame). The broker only routes a gateway's message
into a session opened *for that gateway*. The gateway keeps one PeerConnection
per session (several browsers at once).

**Device + user (#138).** Every session has both, checked independently:
- **device** = the client key, proven on the `auth` channel (pairing, below): *which
  device*. Paired once per browser, e.g. a shared TV.
- **user** = `user` in the gateway's `offer`: the signed-in browser's `users.id` (never
  the Firebase UID), stamped by the broker from the authenticated browser socket; the
  browser can't set it. *Who acts*: any household member signs in on a shared device as
  themselves. The gateway refuses an offer without `user` and keeps it on the session
  for gateway API handlers. It also picks the session's Jellyfin user (#195, "Jellyfin
  policy" below): on a user's first session, once its device has proven a paired key
  and before the tunnel opens, the gateway creates their own viewer (an offer alone,
  i.e. the API, makes none). The gateway never contacts Firebase.
- **role** = `role` in the gateway's `offer` (#194): `admin` | `member`, the user's role
  in *the gateway's* household, from the same membership lookup that lets the offer
  through (never anything the browser sends). The gateway refuses an offer without a
  known `role` and keeps it on the session: admin-only gateway API endpoints answer a
  member `403` (below). No protocol bump: a gateway from before #194 ignores `role` (it
  has no admin-only endpoint), so the API that sends it deploys *before* the
  gateway release that requires it (the reverse of the order above: API PR first).
- Not tied together: a stolen key alone gets nothing without a household sign-in; a
  compromised API alone gets nothing without a paired device. The role is fixed for the session: a demoted admin keeps it until the
  session ends (like a removed membership, #192).

## ICE servers + tunnel report

**ICE servers come per session, in the broker's `ready`** (there is no
free-standing TURN endpoint). Prod: Cloudflare `generate-ice-servers`
mints a fresh credential for each broker socket whose `auth.gatewayId` is a gateway of the user's households,
`customIdentifier` = that gateway's opaque relay tag (relay usage per gateway, #784), passed through, and the broker
revokes it when the socket closes (= the session ends: the gateway gets `bye`).
TTL 4 h is only the backstop for a failed revoke; it must outlast a relayed
session because TURN refreshes need a valid credential. Dev: TURN REST creds for
`STREAMIQ_TURN_URLS`, `username = "<unix expiry>:<user id>"`, `credential =
base64(HMAC-SHA1(STREAMIQ_TURN_SECRET, username))` (coturn `--use-auth-secret`),
expiry only. Neither configured, or Cloudflare failing: STUN only; the browser
then reports `relay: unavailable` in the diagnostics test, fails a forced relay
right after `ready`, and names it in an ICE failure (#585). **Relay off (#785).** A gateway whose heartbeat says `relayOff` gets no credential: STUN
only, and `ready` says `relayOff: true`; the browser then names it ("This gateway allows
direct connections only") in an ICE failure and a forced relay, and `/diagnostics` shows
`relay: off` and skips the forced-relay test. The gateway enforces it too: no TURN of
its own (`STREAMIQ_ICE_*` ignored), the browser's relay candidates dropped (offer SDP and
trickled), and a tunnel that still came up over a relay (a dropped relay reaching it as
prflx) closed. The browser
applies them with `setConfiguration` before creating its offer. `?relay` in the
app URL, or "Force relay" in the Diagnostics panel (shown in debug mode: Settings, for TVs
that can't edit the URL, or `?debug`), sets `iceTransportPolicy: "relay"`
(diagnostic; the e2e uses the panel); `?relay=tls` or its toggle also keep only the
`turns:…:443` URLs. **Untrusted network** (Settings, per device, #1107) is the user's
version of `?relay=tls`: TLS 443 relay only, and never direct: no TLS 443 relay, or a
gateway with its relay off (where the diagnostic force gives way), fails the tunnel
naming the setting. The decision is `forcing()` in `frontend/src/features/pairing/relay.ts`. The
gateway stays on its own config (STUN, optional `STREAMIQ_ICE_*`): the browser's
relay candidate is enough, as the e2e's forced-relay step shows.

**Which path a tunnel uses** (#1180): the browser nominates a candidate pair, and may nominate
another one later. The gateway goes along when the new pair ranks higher, or when its own
selected pair has been silent for 3 s (no ICE check and no answer on it) and the new one has
answered a check. While the old pair is alive, a lower-ranked nomination changes nothing. There
is no ICE restart: when no other known pair works, the browser needs a new tunnel. The gateway logs
each selected pair as candidate types and IP version, and at the end the types the browser
offered (`host (.local)` = behind an mDNS name), never an address.

**Tunnel report** (#390, #782): the gateway records every tunnel in its own history; the
API keeps no per-tunnel data (#783) and the browser can't create, alter or skip a line.
- **Report**: when a session's PeerConnection fails or closes (any path: ICE, `bye`, a
  removed client), the gateway reads once, from pion before `pc.Close()`, `relay`, `ipv6`,
  `bytesSent`, `bytesReceived`, `failure`, `use` and `activeMs` (`tunnel.Report`) and writes
  its line to `state/history/tunnels-YYYY-MM-DD.jsonl` (below), which Activity reads. From the
  gateway's side: `bytesSent` = gateway → client (ICE transport totals). `relay` = either side of the pair is a relay, or
  the browser's side is `prflx` and every candidate the browser signaled is a relay (forced
  relay: a NAT in front of the TURN server, like Docker in the e2e, hides the signaled relay
  address). A tunnel that changed pairs counts as its last one. No pair (ICE never connected) = `relay` and `ipv6` false. `failure`:
  `"ice failed"` (ICE failed before it ever connected; a later loss keeps the pair it had), else, when auth never succeeded, the gateway's last auth outcome
  (`"unpaired"`, a refusal reason) or `"ended before auth"` (incl. a browser that refused the
  gateway's pin: it hangs up before auth), `"not authenticated within 30s"` or `"gateway busy"`
  ("Limits before auth" below); null = the tunnel came up and passed auth. A gateway crash
  mid-tunnel loses that tunnel's line. Older gateways also sent it to the broker as
  a `tunnel` message: the broker ignores it.
- **Use + active time** (#681). `use` = what the tunnel was for, the highest-ranked use among
  the requests it served (the gateway's table in `tunnel/usage.go`, highest first):
  `playback` (a GET under `/Videos/{id}/`: playlists, segments, subtitles), `browsing` (any
  other Jellyfin request), `diagnostics` (`/streamiq/burst`), `management` (any other
  `/streamiq/*`). A new use is a gateway table row + this list + a web label. `activeMs` =
  from the gateway receiving the offer to the end of the tunnel's last request (the shared
  tunnel's idle wait before it closes is not in it). Both absent when no request was served.
- **Browser**: only its measured throughput, to the gateway over the tunnel itself
  (`POST /streamiq/tunnels/throughput`, below), before it closes the socket; a closed tab
  skips it.

The browser's own reading of its pair (`getStats()`; Chrome can report a relayed local
candidate as `prflx`, only relay candidates carry `relayProtocol`, so that counts too) drives
the player's privacy indicator (polled every 2 s) and Diagnostics, not the history.

## Pairing + connection auth

Browser identity = non-extractable WebCrypto ECDSA P-256 **client key**; its
fingerprint = `sha-256 AA:…` over the SPKI bytes. Gateway identity = its ECDSA P-256
**identity key** (`identity.pem` in the state dir); the **gateway pin** = that key's
fingerprint, same form. The DTLS certificate is not the identity: Pion makes a new
one for every tunnel, so the certificate an observer sees in the clear (DTLS 1.2)
links no two tunnels to one gateway (#427). The gateway proves its key inside the
tunnel (step 1); the browser refuses on a bad proof or a key that doesn't match its
pin, before it sends anything on the channel (pairing again is allowed: the
comparison code authenticates the new key). The answer SDP must carry exactly one
distinct fingerprint, a `sha-256` one (the same line repeated at session and media
level counts as one); anything else is refused like a mismatch: it is the
`gatewayDtlsFp` both signatures cover.

The browser opens a data channel labelled **`auth`** (JSON text frames). Until
it is authorized, the gateway closes every other channel immediately. The messages
are the Go types in `gateway/internal/sessions/messages.go`, generated as the
`GatewayAuthMessage` and `ClientAuthMessage` unions.

| # | direction | message |
|---|---|---|
| 1 | gateway → browser | `{type:"challenge", n, spki, sig}` — n = hex(32 random bytes); spki = the identity key, sig = its signature (base64, ECDSA P-256/SHA-256, raw r‖s) over `utf8("streamiq-gateway-v1\|" + gatewayDtlsFp + "\|" + browserDtlsFp + "\|" + n)`. No browser nonce: the gateway's certificate is new for every tunnel, so the proof can't be replayed |
| 2 | browser → gateway | `{type:"auth", spki, sig, pair}` (base64; `pair:true` when the browser has no pin matching the proven identity key — forces steps 4–8 even for an allowlisted key, so a changed key is only accepted via the code). `sig` = ECDSA P-256/SHA-256, **raw r‖s (64 bytes, IEEE P1363)** over `utf8("streamiq-auth-v1\|" + gatewayDtlsFp + "\|" + browserDtlsFp + "\|" + n)` — both DTLS fps of *this* session, so a MITM can't relay it |
| 3 | gateway → browser | `{type:"ok"}` (key on the allowlist and no `pair` → tunnel channels allowed) or `{type:"unpaired"}` |
| 4 | browser → gateway | `{type:"commit", h, name}` — h = hex(SHA-256(utf8(nB))), nB = hex(32 random bytes) |
| 5 | gateway → browser | `{type:"nonce", n: nA}` — only after the commit |
| 6 | browser → gateway | `{type:"reveal", n: nB}` — gateway checks it against h |
| 7 | both | `code = uint32_be(SHA-256(utf8(gatewayKeyFp + "\|" + keyFp + "\|" + nA + "\|" + nB))[0..4]) mod 1e6`, zero-padded to 6 digits; the local gateway page and, for an admin with a paired browser, the web gateway page (`GET /streamiq/pairing/requests`, #956) list the request (code + name, "Compare this code with theirs"), browser shows the code and asks "Does the gateway show this code?" (**It matches** / **It doesn't**): the comparison is confirmed on both sides |
| 8 | gateway → browser | `{type:"approved"}` after **Approve on the local gateway page or the web gateway page** (`POST /streamiq/pairing/decide`; key persisted to `allowlist.json`), or `{type:"rejected", reason}` (Reject, 5-min expiry, no free slot, bad signature/reveal, any message out of order). The browser stores the pin only once it has both `approved` and **It matches**, in either order; **It doesn't** ends the attempt without a pin and closes the connection |

The browser holds the gateway to the same order: after its own `auth` it accepts only
`ok`, or `unpaired` → (its `commit`) `nonce` → (its `reveal`) `approved`, plus
`rejected` at any point; any other message, or one repeated, ends the attempt.

The commit makes the code ungrindable: a MITM gets one guess (10⁻⁶). The gateway
holds that to one guess per connection:

- **One `auth` channel per connection.** The gateway serves the first; any later
  channel labelled `auth` on the same PeerConnection is closed without reading a
  message, whether the first handshake succeeded, failed or is still running. A
  new attempt needs a new connection (a new broker session).
- **One `commit` per channel**, so one `nonce`. A second `commit` (or any message
  out of order) gets `rejected` and the channel is closed; nothing after a
  `rejected` is handled.
- **The pairing slot is taken at `commit`**, before the `nonce` is sent. There are
  3 slots; with none free the `commit` gets `rejected` (`too many pending pairing
  requests`) and no `nonce`. The slot is held until the exchange ends: Approve,
  Reject, expiry (5 min for the `reveal`, 5 min for the decision), a bad `reveal`,
  or the channel or connection closing. A request whose connection closed leaves
  the pending list. An exchange that ends between `commit` and `reveal` is
  logged.
- **One slot per user** (`offer.user`, `pairing.MaxPendingPerUser`): a second
  `commit` from a user whose exchange still runs gets `rejected` (`this user is
  already pairing a browser`), so one account can't hold every slot. The browser
  shows both full-queue rejections as busy ("Try again in a moment"), not as a
  refusal, and ends its attempt when the pairing view unmounts, which frees the slot.

**Limits before auth** (#758, `gateway/internal/sessions/limits.go`). A connection
is *not authenticated* from its offer until `ok` or `approved`:

- **At most 8 at once** (`MaxUnauthed`). An offer over it builds no PeerConnection:
  the gateway sends the broker `{type:"error", session, error:"gateway busy"}` and
  records that failure in its tunnel history; the broker relays only this one reason
  (`protocol.GatewayBusy`; any other gateway `error` is dropped), and the browser
  shows "The gateway is busy. Try again in a moment." with Retry.
- **30 s from the offer** (`UnauthedFor`). Still not authenticated then and no
  pairing exchange running (an accepted `commit`) → the gateway closes the
  PeerConnection; the history line's failure is `not authenticated within 30s`, or
  `ice failed` when ICE never connected. A running exchange keeps its 5-minute
  windows; one that ends without `approved` is closed at the next 30-s check after
  it. The browser sees the connection close.

**Remove** (local gateway page, or `POST /streamiq/clients/remove` from the web
app: an admin any client, #311; a member only its own, #341) drops the key from `allowlist.json` and closes
every open session authed with it: the gateway closes the PeerConnection, so all
its channels end. Signaling can't do this — the tunnel is peer-to-peer and the
broker never sees client keys. No message is sent; the browser sees the
connection close, and its next connect gets `unpaired`.

**Shared test vectors**: `gateway/internal/pairing/testdata/vectors.json`, read by the Go
tests (`gateway/internal/pairing`) and `frontend/src/features/pairing/crypto.test.ts`: a
client key (`pkcs8`/`spki`/`keyFp`), both DTLS fingerprints, `n`, the client's `sig`
(made with WebCrypto, so it catches a P1363-vs-ASN.1 mismatch), the gateway's `proof`
(made with Go's `Prove`, the same key as identity key) and a comparison `code`.

Once authorized, tunnel requests use the framing below, one channel each.

## Tunnel framing

The browser tunnels HTTP to the gateway's local Jellyfin over data channels.
**One data channel per request**: the channel *is* the request/response
lifecycle. There are no request IDs, no length prefixes and no multiplexing, so
there's no head-of-line blocking between requests. Any channel label other than
`auth` is a tunnel request. The gateway serves at most 32 tunnel channels at
once per connection (`tunnel.MaxChannels`); one over that is closed without a
response head, which the browser sees as a failed request.

Sequence on a request channel:

1. **Browser → gateway** (one text frame): the request.
   ```json
   { "method": "GET", "url": "/Items?parentId=…", "headers": { "Range": "bytes=0-99" }, "body": "{…}" }
   ```
   `url` is origin-relative. `body` is optional, a UTF-8 string of at most
   64 KB (small JSON for `POST`; `Content-Type` defaults to `application/json`).
   Headers are forwarded, except credentials (below). **`Range` must survive
   intact or seek breaks.**
2. **Gateway → browser** (one text frame): the response head.
   ```json
   { "status": 206, "headers": { "Content-Range": "bytes 0-99/9723", "...": "..." } }
   ```
   A refused request gets a head (then EOF) only: `403` (not allowlisted), `413` (body too
   large), `503` (gateway has no Jellyfin key), `502` (Jellyfin unreachable). The
   gateway API (below) refuses with its own statuses (`400`, `404`, `409`), and answers
   its own failure with `500`.
3. **Gateway → browser** (zero or more binary frames): the body, in ~60 KB
   chunks under `bufferedAmount` backpressure. A whole segment is never sent
   as one message.
4. **Gateway → browser** (one text frame): `{"eof":true}`, the end of the body.
   If the body broke off part-way (upstream read or send failed), this frame is
   `{"error":"…"}` instead, and the browser fails the request. The browser also
   fails it when the body's size differs from `Content-Length` (#263).
5. **Browser closes the channel.** The gateway closes only if the browser hasn't
   within 10 s (`EOFGrace`). A channel that closes before the EOF frame is a
   failed request. The gateway must not close first: Chrome 87 (webOS TVs) drops
   frames still in flight on a remote close (#71, #72).

The head and EOF (or error) are **text** frames and body chunks are **binary**, so the
browser tells them apart by type.

**Media bytes are untouched.** The gateway never negotiates or applies
content compression for the browser. Go's default transport would inject
`Accept-Encoding: gzip` and silently decompress, which rewrites the body and
drops `Content-Length`. Compression stays end-to-end. The one rewrite is
key redaction in text responses (below).

### Gateway API (`/streamiq/*`, #138)

Every tunnel request whose path starts with `/streamiq/` (the prefix matched
case-insensitively, like Jellyfin's routing) is answered by the **gateway
itself** and never proxied to Jellyfin; none needs a Jellyfin token. Only an
exact, unencoded path with its method (`GET`, or `POST` on the screen endpoints,
`/streamiq/name`, `/streamiq/relay`, `/streamiq/clients/remove`, `/streamiq/clients/rename`, `/streamiq/clients/profile`, `/streamiq/pairing/decide`, `/streamiq/libraries/online`, `/streamiq/libraries/extras`, `/streamiq/libraries/rescan` and `/streamiq/update`) matches an endpoint; an unknown, unclean or
percent-encoded path under the prefix is `404`; a known path with another method
is `405` with an `Allow` header listing its methods, no body (#436; `HEAD` is never
served, so a `GET` path answers it `405` with `Allow: GET`), checked before the
admin-only role check. A `body` over 64 KB is `413`. A handler's own failure
(e.g. `/streamiq/name` can't write `state/gateway.json`) is `500`, never the `502`
that means Jellyfin is unreachable (#327). Like every
tunnel request it exists only after connection auth: an unpaired browser gets
no tunnel channels. The session's user (`offer.user`) and role (`offer.role`) are
known to handlers. An endpoint can be marked **admin-only** (the route option
`tunnel.AdminOnly`): a session whose role isn't `admin` gets `403`: `/streamiq/name`,
`/streamiq/relay`, `/streamiq/update`, `/streamiq/pairing/*` and `/streamiq/libraries*` so far; #89 decides per endpoint. `/streamiq/clients*` is
open to a member for its own client key only (#341, below). Code: the router in
`gateway/internal/tunnel/api.go` (`net/http` handlers, each in the package that owns
its feature, registered in `gateway/cmd/gateway/main.go`). The request and response
bodies are Go types in a types-only file of the package that serves them, generated
into `frontend/src/generated/`: `gateway/internal/{tunnel,screen,pairing,onboarding,update,history}/types.go`, `gateway/internal/jellyfin/librarytypes.go`,
and `/streamiq/status` in `gateway/cmd/gateway/status.go` (with `host/load.go`,
`jellyfin/viewer.go`).

**`GET /streamiq/status`** (#146, #140): `200`, JSON, built on each request.
Fields are added over time; a client ignores ones it doesn't know.
```json
{ "transcoding": "nvenc", "os": "windows", "arch": "amd64", "startedAt": "2026-11-10T08:00:00Z",
  "jellyfin": { "reachable": true, "version": "10.11.2", "untested": false, "token": "ok", "offline": "enforced" },
  "pairedClients": 2, "activeSessions": 1,
  "viewer": { "shared": true, "reason": "admin-refused" },
  "remoteUpdate": "no task",
  "host": { "cpu": 12.5, "memory": { "used": 8123456789, "total": 17179869184 },
            "disk": { "free": 120000000000, "total": 1000000000000 } } }
```

| Field | Values |
|---|---|
| `transcoding` | `"nvenc"` / `"qsv"` / `"none"`: the `STREAMIQ_JELLYFIN_HWACCEL` the gateway applied to a Jellyfin it set up; `"unmanaged"`: a Jellyfin the user brought (the gateway doesn't own its settings) |
| `os`, `arch` | Go's `GOOS` / `GOARCH` |
| `startedAt` | gateway process start, ISO 8601 UTC |
| `jellyfin` | `reachable`, `untested` (version outside the tested line), `version`, `token`: `ok` / `missing`, `offline` (#321, from `jellyfin-compose.yml` on each request): `enforced` (the jail is on: Jellyfin has no internet access) / `allowed` (online lookups possible); absent when the gateway has no compose file (a Jellyfin the user brought, or native) |
| `pairedClients`, `activeSessions` | counts only, no client names (#65) |
| `viewer` | the calling session's Jellyfin viewer (#242): `shared: false` = the user's own; `shared: true` = the shared `streamiq-viewer` (#195 fallback), with a `reason` code: `admin-refused` (Jellyfin refused the gateway's admin sign-in), `no-admin` (the gateway has no Jellyfin admin of its own), `failed` (anything else; retried on the user's next session). The web app words it; an unknown code shows no reason. No credentials, no Jellyfin ids. The web app shows a guest-mode banner on the library and player while `shared` is true; no field (older gateway) = no banner |
| `host` | the box's live load (#671), never stored: `cpu` busy % (0–100, averaged over the last ~10 s by a background sampler; absent until its first sample), `memory` `used`/`total` bytes (physical), `disk` `free`/`total` bytes of the disk transcodes fill (#705): the smaller (by free) of `/cache` in the managed Jellyfin container (`df` inside it: a bind folder's drive or Docker's own disk) and the drive holding `jellyfin-compose.yml`, because Docker Desktop's sparse VM disk claims far more free space than the host drive under it; the sampler reads both every ~10 s; absent without a compose file. A field the platform can't measure is left out: macOS sends only `disk`. The web gateway page asks again every 10 s while Status is open and leaves `host` out of its offline cache |
| `remoteUpdate` | `true` = `POST /streamiq/update` would start an update now (#312); else a code saying why not (`update.Refused*`; the web app has the text per code, an unknown one gets a generic text): `unsupported` (not Windows), `dev build`, `running` (an update already running), `up to date`, `no task` (no logon task). No field (older gateway) = update by hand |

The web gateway page caches the last response per gateway in `localStorage` and
shows it as "as of <time>" while the gateway is offline.

The setting, not a live transcode, is the answer on purpose: Jellyfin doesn't
fall back to the CPU silently (a broken GPU setup fails playback), and
Jellyfin's `/Sessions` can't tell more to the viewer token (spike on #86). A
gateway older than this endpoint answers `404`; the web gateway page then says
to update it.

**`GET /streamiq/health`** (#781, any member) → `200`, the health the gateway recorded
itself in `state/history/` (JSON Lines, a file per UTC day, 7 days
kept): its rows of the last 7 days, oldest first, led by the latest row before them, each
`{ "at", "jellyfinReachable", "jellyfinVersion", "gatewayVersion", "tunnels", "transcodes",
"cpu", "memory" }` (null = not measured; `[]` before the first). A row is recorded
when it adds something (every 30 s the gateway checks; a change of `jellyfin`, `os`,
`arch`, `transcoding`, `offline` or its version, else every 5 min, never within 25 s). A
gateway older than this endpoint answers `404`.

**`GET /streamiq/tunnels[?scope=household]`** (#782) → `200`, the tunnels to this gateway
the gateway recorded itself, one JSON line per ended tunnel in `state/history/` (a file per
UTC day, 30 days kept), the same fields the report has plus who and when: `[{ "id" (the
broker session), "gatewayId" (the enrollment that wrote it: a re-enrolled gateway, maybe in
another household, answers none of its earlier lines), "createdAt" (the offer), "endedAt", "relay", "ipv6", "bytesSent",
"bytesReceived", "throughputKbps", "failure", "use", "activeMs" }]` (null = none). A tunnel
that failed on the gateway (ICE, auth, busy) is a line too; one that never reached it is
nowhere. Without `scope`: the session's user's own; `scope=household` (admin only, a member
gets `403`; another value `400`): every member's, each with `userId`. The last 30 days,
newest first, at most 200. The user and role are the session's (the broker's offer), never
the request's. A gateway older than this answers `404`.

**`GET /streamiq/tunnels/summary`** (#782, admin-only) → `200` `[{ "userId", "tunnels",
"hidden", "failed", "relayedBytes" }]`: per user over every line of the 30 days, most
tunnels first. `hidden` = management or diagnostics without a failure (what Activity hides by
default), `relayedBytes` = both directions of every relayed line.

**`POST /streamiq/views`** (#1012) `{ "itemId" }` → `204`: one view of that Jellyfin item
by the session's user, stamped with the gateway's time, appended to `state/history/` (a file
per UTC day, kept forever). The web app sends it once per playback, after 10 s really
played. Within 3 h of that user's last recorded view of the same item it stores nothing
(the same watch, #1023) and still answers `204`. No user on the session → `403`; not JSON or not a Jellyfin id → `400`.
**`GET /streamiq/views`** (#1012) → `200` `[{ "itemId", "at" }]`: the session's user's own
views, newest first, at most 500 (the watch history); the user is the session's, never the
request's. With `?itemId=<id>` (#1013): all of that user's views of that item, uncapped (the
item page's view count); not a Jellyfin id, or the parameter twice → `400`. A gateway older
than `?itemId=` ignores it (the client counts only that item's rows); one older than these
answers `404`.

**`POST /streamiq/reports`** (#1033) `{ "kind": "playback" | "diagnostics", "text" }` →
`204`: a problem report the user sent by hand (the player's "Report a problem",
/diagnostics' "Send to gateway"), stored unparsed as `state/history/report-<unix nanos>-<rand>.json`
with the gateway's time, the session's user, device (client key + its pairing name), tunnel
(the session it arrived on and its route), the gateway version and a health sample taken on
receipt (the fields of a `GET /streamiq/health` row, not a stored one), and the gateway's own
log lines of the 5 minutes before it (#1075; the JSON records, newest 500): those of every
tunnel that authenticated with the session's client key, closed ones too, and those of no
tunnel; a line about one tunnel carries it as the record's `session` attribute (`tunnel.Logf`). The newest 20 of the
last 30 days are kept. The body is capped by the tunnel's request body (64 KiB, `413`; the
web app trims the oldest lines to fit), not JSON / an unknown kind / an empty text → `400`,
no user on the session → `403`. A gateway older than this answers `404` (the web app says
it couldn't be sent).
**`GET /streamiq/reports[?scope=household]`** (#1033) → `200` `[{ "id", "gatewayId", "at",
"device", "deviceKey", "tunnel", "route", "kind", "gatewayVersion", "health", "textBytes"?,
"logLines"? }]`, newest first, without the bodies (#1102): like `GET /streamiq/tunnels`, the
session's user's own, or (admin only, `403` for a member, another value `400`) every member's
with `userId`; another enrollment's reports are never answered. **`&id=`** / **`?id=`** →
`200` that one report whole, plus `"text"` and `"log"`?, under the same rules; an id outside
them → `404`. `log` (and its count `logLines`) goes to an admin only (its error lines name LAN
addresses).
**`GET /streamiq/tags`** (#1038) → `200` `[{ "name", "itemIds" }]`: every tag on the gateway
with the Jellyfin items that carry it, by name (case-insensitively). Tags are the gateway's,
shared by every session, admin or member (`state/tags.json`). An item Jellyfin no longer
has loses its tags 7 days after the gateway's daily check first missed it (#1056), never by a client.
**`PUT /streamiq/tags/{itemId}`** (#1038) `{ "tags": ["funny"] }` → `204`: replaces that item's
tags; `[]` removes the item. Each tag is trimmed and 1–32 characters, at most 20 per item,
duplicates merged case-insensitively (the first spelling stays). Not a Jellyfin id, not JSON,
no `tags` list or a broken rule → `400` and nothing changes. A gateway older than these
answers `404` (the item page then shows no tags).
**`GET /streamiq/wishes`** (#1134) → `200` `[{ "id", "text", "userId", "createdAt", "state",
"closedAt"?, "note"? }]`: every wish on the gateway, newest first, to every session, admin or
member (`state/wishes.json`). `userId` is the requester's `users.id`: the gateway keeps no names.
`state` is `open`, `done` or `declined`; `closedAt` and `note` only on a closed wish. A wish
closed for 30 days is removed by the gateway (at start, then daily).
**`POST /streamiq/wishes`** (#1134) `{ "text": "Alien" }` → `201` the new wish: open, for the
session's user. The text is trimmed and 1–200 characters (`400` otherwise, or not JSON); a
gateway holds at most 500 wishes (`409`); no user on the session → `403`.
**`PUT /streamiq/wishes/{id}`** (#1134, admin only: `403` for a member) `{ "state": "done",
"note": "On the NAS" }` → `204`: closing sets `closedAt` (kept when it was closed already) and
the note (trimmed, at most 200 characters); `open` reopens it and drops both. Another state or a
longer note → `400`.
**`DELETE /streamiq/wishes/{id}`** (#1134) → `204`: the requester withdraws their own open
wish, an admin removes any; otherwise `403`. An unknown id → `404` (PUT too). A gateway older
than these answers `404`.

**`POST /streamiq/tunnels/throughput`** (#782) `{ "throughputKbps": 4200 }` → `204`: the
gateway → client throughput the browser measured (the tunnel's last burst measurement,
below), kept for this session's own tunnel and written with its line when it ends; missing,
zero or negative = none, a later call replaces it. Not JSON → `400`. Served by the tunnel
itself (`tunnel.NewRouter`, like burst and route) and counted as neither use nor active time:
it comes as the tunnel closes, after a shared tunnel's idle wait. The web app sends it only
on a connected tunnel and closes after 2 s at most without an answer.

**`POST /streamiq/name`** (#310, admin-only) `{ "name": "Living room NAS" }` → `200`
`{ "name": "<stored>" }`. The name is trimmed, 1–100 characters counted in UTF-16
units like the API (the enrollment bound; an emoji counts 2), no control characters,
else `400`. The gateway writes it to `state/gateway.json` (atomically) and uses it at
once (local page, backup file names, logs), then sends an early heartbeat so
`GET /api/gateways` shows it within a second. A gateway older than this endpoint
answers `404`; the web app then says to update it.

**`POST /streamiq/relay`** (#785, admin-only) `{ "relay": false }` → `200` `{ "relay":
<stored> }`; a body without a boolean `relay` is `400`. Off = direct connections only
(ICE servers, above). Stored in `state/gateway.json` as `relayOff` (`false` or no field = on, the
default), then an early heartbeat. The CLI's `gateway relay on|off` writes the same file
with the gateway stopped. An older gateway answers `404`; the web app says to update it.

**`GET /streamiq/clients`** (#311) → `200`
`[{ "keyFp": "…", "name": "Pixel 8 · Chrome", "addedAt": "2026-11-01T10:00:00Z", "self": true, "profile": null }]`:
the allowlist (`allowlist.json`); `self` = the calling session's client key; `profile` =
its last stored probe (below) or `null`. A member's list holds only its own entry (#341).
**`POST /streamiq/clients/remove`** (#311) `{ "keyFp": "…" }` → the Remove above, then
`200 {}`; a member naming any key but its own `403` (#341), unknown key `404`, a failed save of `allowlist.json` `500`. The calling
browser's own key is removed only once the reply is delivered (the browser closed the
request channel, at most `EOFGrace` 10 s later), so it still gets its `200` before its
session closes.
**`POST /streamiq/clients/rename`** (#365) `{ "keyFp": "…", "name": "Living room TV" }` →
`200 { "name": "<stored>" }`, saved in `allowlist.json`. The name rules of
`/streamiq/name` (trimmed, 1–100 UTF-16 units, no control characters, else `400`); the
access and errors of remove (a member names only its own key, `403`; unknown key
`404`; failed save `500`, the old name kept). An open screen keeps the name it opened
with until it opens again. The web app offers it once right after pairing (prefilled
with the paired name, Skip keeps it) and on the Paired clients list; a gateway older
than this answers `404`. Names and keys stay on
the gateway: the API never sees or stores them.
**`GET /streamiq/pairing/requests`** (#956, admin-only: a member `403`) → `200`
`[{ "id": "…", "name": "Pixel 8 · Chrome", "code": "123456", "user": "<users.id>", "expires": "2026-11-25T10:05:00Z" }]`:
the pending pairing requests (memory only, the local gateway page's list); `user` = the
requester's `users.id` (`offer.user`), so the web app can name the member.
**`POST /streamiq/pairing/decide`** (#956, admin-only) `{ "id": "…", "approve": true }` →
Approve/Reject exactly like the local gateway page, then `200 {}`; an approved key's
`allowlist.json` entry records the approving session's client key (`approvedBy`; absent
for a local page approval); an unknown, expired or
already decided id `404`, no id `400`, a failed save of `allowlist.json` `500`. Approval
goes over the admin's own paired tunnel, never through the API or broker. A gateway older
than this answers `404`: the web gateway page then shows no requests. The first device of
a gateway still pairs only on the local gateway page.
**`GET /streamiq/libraries`** (#429, admin-only: a member `403`) → `200`
`[{ "id": "…", "name": "Films", "offline": true, "extras": "off", "scanning": true, "progress": 42 }]`:
a managed Jellyfin's libraries, read live from Jellyfin (`GET /Library/VirtualFolders`;
the gateway stores nothing about them). `offline`: every metadata and image fetcher
of every type the library holds is off; `extras` `on` / `off` / `custom` (trickplay,
chapter images, LUFS: all, none, a mix); `scanning` while Jellyfin refreshes it, with
`progress` 0–100 (else `0`). Each call signs the gateway's Jellyfin admin in and out:
the web app polls it only while a library scans, every 3 s.
**`POST /streamiq/libraries/online`** `{ "id": "…", "on": false }` (off: every
fetcher off; on: the fetchers Jellyfin enables for a new library),
**`POST /streamiq/libraries/extras`** `{ "id": "…", "on": true }` and
**`POST /streamiq/libraries/rescan`** `{ "id": "…" }` (#429, admin-only) → `200 {}`.
Online and Extras change only their own fields of that library's options (#322).
Rescan starts Jellyfin's refresh of that one library (`POST /Items/{id}/Refresh`,
recursive, metadata and images only where missing: new, changed and removed files)
and returns at once; Jellyfin queues it, so the list may read idle for a moment
before `scanning`. The POSTs without an id: `400`. All four: a Jellyfin the gateway didn't set up
`409` (the web app says the libraries are managed in Jellyfin's Dashboard); a
Jellyfin failure (unreachable, an error, an unknown id, the stored admin password refused) `502` with
`{ "error": "<Jellyfin's message>" }`. A gateway older than this answers `404`.
**`POST /streamiq/clients/profile`** (#792) `{ "probe": { "h264": {…} | null, "hevc": {…} | null,
"av1": {…} | null, "audio": ["aac", …], "surround": true }, "compatible": false }` → `200 {}`:
the web app's capability probe (`Probe` in `gateway/internal/pairing/types.go`) and its
Compatible mode setting, stored for the **calling session's own client key** (any key in
the body is ignored) in `profiles.json` with the gateway's `probedAt`; the latest replaces
the last, and it goes with the client's Remove. `profiles.json` is apart from
`allowlist.json` and written atomically: unreadable, it only empties the profiles. A body
over 4 KiB, a missing `audio` list (or `h264` without `profiles`), or names that aren't
short lowercase words (at most 8 per list) `400`; unknown fields are ignored, so a newer
web app still stores on an older gateway. A failed save `500`. The web app posts it at
each playback start and only logs a failure; a gateway older than this answers `404`.

**`POST /streamiq/update`** (#312, admin-only, body ignored) → `202 { "version": "1.5.0" }`: the
gateway started a detached `gateway update` (output in `update.log` next to the binary) for the
newer release its daily check found. That process outlives the logon task it stops: it
downloads and checks the release, backs up the gateway, ends the task, swaps the binary and
starts the task again (the update in `docs/install.md`). The gateway goes down a few seconds
after the reply and comes back on its own; its heartbeat `version` is the result (no API
change). `409 { "reason": "<code>" }` = nothing started, the same codes as `remoteUpdate`
above (one updater at a time). A failure to start the process is `500`. Windows with the
logon task only: on Linux the systemd unit's restart needs `sudo`, macOS has no service (#277).
The updater installs the latest release when it runs, which can be newer than the
`version` in the reply (the daily check's); the web app counts any other version as done.
A gateway older than this answers `404`.

**`GET /streamiq/route`** (privacy badge, #428): `200`, JSON `{"route": "lan" | "direct" | "relay"}` for the tunnel the request came on, from its selected candidate pair at that moment. `lan` = not relayed and the browser's address is inside a subnet of one of the gateway's up interfaces (loopback, point-to-point links and interfaces without a MAC, i.e. WireGuard/Tailscale tunnels, excluded), or an mDNS `.local` name (pion resolves those only over link-local multicast). The library and the player ask every 10 s over their tunnel, the shell badge once per page load over a short check tunnel; a gateway older than this answers `404` and the badge shows only direct / relayed.

**`GET /streamiq/burst[?size=N]`** (throughput test, #90): `200`,
`Content-Type: application/octet-stream`, `Content-Length: N`, then N generated
bytes through the normal chunking and backpressure above. `size` defaults to
4 MiB and is capped at 16 MiB; anything else (over the cap, negative, not a
number) is `400`. The client times a `size=1048576` warm-up burst (dropped:
mostly ramp-up), then 3 bursts sized to last ~2 s at the previous read
(1–16 MiB), and keeps the median (Mbps): the player's Auto quality caps
`MaxStreamingBitrate` at 70 % of it. It measures only when playback
starts with Auto (never while browsing, never for Source, Raw or a rung) and
again on a `navigator.connection` `change` that switched the connection type.
Each reading is stored in localStorage with its time, per gateway +
direct/relay + connection type; one younger than the per-device "Measure
connection speed" setting (every 30 min / 2 h, the default / day) is used
without bursts, and with the setting Off only `/diagnostics` "Test connection"
measures (it always does, fresh). Only a fresh measurement goes to the tunnel history
(`throughputKbps`). With the client's data saver on a run is just 3
`size=1048576` bursts (no warm-up, ~3 MB), not stored, and Auto stays at 480p.

### Screens: phone as remote (`/streamiq/screen*`, #95, #179)

A TV in screen mode is remote-controlled by a phone on the **same gateway**: the
gateway relays the commands, so the API is not involved and what's watched never
reaches the API. Both devices are paired clients with their own tunnel.
Code: `gateway/internal/screen/screen.go`; the commands and state: `gateway/internal/screen/types.go`.

- **Opt-in is structural.** A screen exists only while a session holds its
  `GET /streamiq/screen` response open, and is removed the moment that channel
  closes (Back, tab closed, session ended). Commands go only to screen ids, so a
  session that never opened a screen can't be reached.
- **Screen id**: random per screen (`crypto/rand.Text()`, 26 chars, base32), not
  the client key; a reconnect gets a new id. No keep-alive on the held response:
  an idle tunnel survives 60 min direct and relayed (#178).
- **Who controls: the whole household** (#245, decided). Any paired client of the
  gateway, whichever user is signed in, lists and controls every open screen; there
  is no per-user or role filter. A shared living-room TV is the point of the remote.
- **Whose progress: the TV's user.** The TV plays through its own session, so resume
  and played state land on its signed-in user's Jellyfin viewer, even when another
  user's phone started or controls playback. To watch as B, sign the TV in as B.

**`GET /streamiq/screen`** (TV): opens this session's screen, named by the
client's pairing `name`. `200`, `Content-Type: application/x-ndjson`, no
`Content-Length`; the body stays open and carries one command per line (below),
as the phone sent it, re-encoded by the gateway (unknown fields dropped), in
arrival order: with two phones, the last command wins. The body never ends with
an EOF frame: the TV closing the channel (or its session ending) is the end of
the screen, and the gateway never closes it first. A session that already holds
an open screen gets `409`.

**`POST /streamiq/screen/state`** (TV): the screen's playback state. The TV checks it
every second and on every player event, and posts when something other than the
position changed, when the position is more than 1.5 s off what the last post
predicts (a seek, a stall), 10 s after the last post, or when the last post failed
(#1073: each post is a data channel). `204`. `404` from a session without a screen; `400`
if malformed (negative ticks, `itemId` not a Jellyfin id, `audio` < 0, `subtitle` < -1,
a `next` without a Jellyfin `itemId` or with `secondsLeft` < 0).
```json
{ "itemId": "aad7…", "positionTicks": 1200000000, "durationTicks": 26000000000,
  "paused": false, "audio": 1, "subtitle": null }
```
Ticks are integers (Jellyfin ticks, 10⁷ per second; a fractional number is
`400`). `audio` / `subtitle` are Jellyfin stream indexes, `subtitle: -1` = off,
`null` = not known; `itemId` is `""` while nothing plays. `next` is there only while
the TV's next-episode countdown card shows (#1098):
`"next": { "itemId": "<the next episode>", "secondsLeft": 7 }`; at 0 the TV plays it.
The TV's own Autoplay setting decides: off, no card and no `next`.

**`GET /streamiq/screens`** (phone): the open screens on this gateway, `200`, JSON;
`state` is `null` until the TV first posts one. While it plays, the gateway moves
`positionTicks` on by the time since the post arrived, up to `durationTicks`; the
TV's and the gateway's clocks are never compared.
```json
[ { "id": "K3Q…", "name": "Living room TV", "state": { "itemId": "aad7…", "...": "..." } } ]
```

**`POST /streamiq/screens/{id}`** (phone): one command to that screen. `204` once
queued for the TV; `404` for an unknown id (or a screen that closed); `400` for a
malformed command or a field that doesn't belong to its type; `413` over 64 KB.
A TV that isn't reading keeps the newest 16 commands (the oldest are dropped).
Each POST is its own channel, so a client that needs its own commands in order
sends the next one after the previous `204`.

| Command | Fields |
|---|---|
| `{"type":"play","itemId":"…","startTicks":0}` | `itemId` required (Jellyfin id); `startTicks` optional, integer ≥ 0 |
| `{"type":"pause"}` / `{"type":"resume"}` / `{"type":"stop"}` | none |
| `{"type":"cancelNext"}` | none; cancels the countdown in the state's `next` (Play now is a `play` of its `itemId`) |
| `{"type":"seek","ticks":1200000000}` | `ticks` required, integer ≥ 0 (absolute position) |
| `{"type":"tracks","audio":1,"subtitle":-1}` | at least one; Jellyfin stream index (`audio` ≥ 0, `subtitle` ≥ -1; -1 = off) |

### Jellyfin policy (gateway, `gateway/internal/tunnel/jellyfin.go`)

The browser authenticates to StreamIQ, never to Jellyfin, and a paired browser
stays a *viewer*:

- **Credential injection.** The gateway holds a Jellyfin user token per StreamIQ
  user (#195): their own hidden, non-admin viewer `streamiq-<users.id>`, created on
  their first paired session (the offer's `user`, lowercased; one at a time, so two
  sessions at once make one), plus the shared viewer `streamiq-viewer` (#50) as the fallback. A session whose
  user has no viewer (creating it failed: the gateway log and local page say why, the
  next session tries again; after Jellyfin refused the gateway's admin, not until it has
  new admin credentials, since Jellyfin locks out users after failed sign-ins: on a
  Jellyfin the user brought, the next admin login on the local page; on one the gateway
  set up, a page login as `streamiq` with its changed password, or that password put into `state/jellyfin.json`, which the gateway re-reads when it changes) plays as `streamiq-viewer`. `gateway/internal/jellyfin`
  creates viewers with the gateway's own admin (`streamiq`, or hidden `streamiq-admin`
  on a Jellyfin the user brought) and logs that session out again; tokens and
  passwords are in `state/jellyfin.json` (`users`: `users.id` → viewer). No admin
  credential ever reaches the tunnel. It sets
  `Authorization: MediaBrowser Token="…"`, and drops browser-sent `Authorization`,
  `Cookie`, `X-Emby-*` and `X-MediaBrowser-*` headers, and `api_key`/`ApiKey`
  query parameters. Jellyfin itself refuses admin calls with this token. Every
  viewer's policy: not admin, hidden, no content deletion, no remote control of
  other users or shared devices, no public sharing, no collection, subtitle,
  lyric or Live TV management; all libraries.
- **User pinning.** Every request gets `userId=<id of the session's viewer>`, and any
  browser-sent `userId` is dropped (Jellyfin also answers `403` to another
  user's id with this token). Resume and played state are per StreamIQ user.
- **Allowlist.** Defense in depth on top of the viewer token: only these pass
  (anything else is `403`):

  | method | path |
  |---|---|
  | GET | `/System/Info/Public` |
  | GET | `/UserViews`, `/Items`, `/UserItems/Resume`, `/Items/{id}` |
  | GET | `/Shows/{id}/Seasons`, `/Shows/{id}/Episodes`, `/Shows/NextUp` |
  | GET | `/Items/{id}/Images/{type}[/{index}]` |
  | GET | `/Videos/{id}/…` (HLS playlists, segments, subtitles) |
  | POST | `/Items/{id}/PlaybackInfo` |
  | POST | `/UserItems/{id}/UserData` (resume position, played, favorite) |

  The path must already be clean: no `..`, no `//`, no percent-encoding, not
  absolute. `{id}` is 32–36 hex digits or dashes. `/Videos/` matches in any
  case (Jellyfin routes case-insensitively; `PlaybackInfo`'s `TranscodingUrl`
  says `/videos/`).
- **Redaction.** Jellyfin writes `ApiKey=<token>` into the URLs inside its HLS
  playlists. Text responses (`json`, `mpegurl`, `text/*`, at most 16 MB) are
  buffered, the session's token is replaced with `redacted`, and `Content-Length` is
  recomputed. The follow-up request then carries `ApiKey=redacted`, which the
  gateway strips like any other browser-sent key.
- **Token repair.** Once a minute the gateway checks every viewer's token (`GET /Users/Me`).
  On `401` it signs in again as that viewer with its stored password. If Jellyfin
  refuses that too: for `streamiq-viewer`, the local gateway page asks for an admin
  login again; a user's own viewer is dropped and made again on their next session.

Resume goes through `UserData` (`PlaybackPositionTicks`). `/Sessions/Playing*`
isn't allowlisted (not needed).

### Browser mechanism: hls.js custom loader, not a Service Worker (decided)

Playback is Jellyfin **HLS**, so a custom hls.js loader
(`frontend/src/features/player/loader.ts`) reads straight from the data
channel in **page context**, where the channel handle already lives. A Service
Worker would add a `postMessage` hop (the channel can't live in the SW). It
would also need register+activate before it controls the page, and it can be
killed mid-stream. A SW only earns its keep to put arbitrary Jellyfin traffic
behind a real URL (e.g. iOS native HLS, which needs a URL), so it's deferred
until a concrete need appears. The master playlist is loaded from a sentinel
origin (`https://gateway.tunnel`) that can never be fetched directly. The
loader strips it back to an origin-relative path, so nothing bypasses the
tunnel. Posters go through the tunnel too, as blob URLs.

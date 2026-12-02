# Evening journey

Version: 2. A change to a task's goal, done-when or budget bumps it; the report
then compares that task to the previous run with a note, not as a regression.

- **Account:** `jonas@streamiq.test` / `preview-password` (a member of *Preview
  Home*, the household with the gateway).
- **Devices:** TV = a 1920×1080 tab at `https://localhost:41111` in TV mode,
  remote = keys only. Phone = a tab at `https://127.0.0.1:41111`, preset
  `iphone-14-pro-max`, not TV mode, taps only. Both in the preview's **Default**
  profile; the two addresses are two origins, so each has its own storage (TV
  mode, sign-in, pairing): on one origin the phone would be in TV mode too and
  never offer Play on….
- **Media (preview seed):** *The Overlook Files* S01E02 (7 min, English + German
  audio, English subtitles), *Harbor Lights*, *Neon Harbor*, the *Summer Coast*
  photo album.

## Setup

The orchestrator does this before the black-box pass (none of it is a task):

1. TV tab at `https://localhost:41111`, 1920×1080: sign in as jonas.
2. `localStorage.setItem('streamiq.settings.tv', '1')`, reload.
3. Pair: Pair this browser → It matches (the preview approves the gateway side).
4. "Last night": open *The Overlook Files* S01E02, play it, seek to 2:00, let it
   play 70 s (a resume point is saved only after 60 s really played), Back to the
   start screen. Continue watching now shows it at about 3:10.
5. *Harbor Lights* is not a favorite; subtitles off and the audio English for this
   device.
6. Phone tab at `https://127.0.0.1:41111`: sign in as jonas, pair, TV mode off.
7. Close the setup tabs.

## Reset (before the white-box pass)

Redo step 4 (resume point back to about 3:10), un-favorite *Harbor Lights*, turn
subtitles off and the audio back to English, and take the TV out of screen mode
(**Leave**). Before E8 the white-box pass puts it back in (**Use as screen**),
as the tester does.

## Black-box brief

Two messages, each copied verbatim; nothing else about the app. The TV part is
reported before the phone part starts. The second names **Use as screen** as an
uncounted step: screen mode has to be on for E8, and the orchestrator can't do
it (preview tabs belong to the thread that opened them).

**Message 1** (after "Run the `ux-tester` skill."):

> **Persona:** You're Jonas. It's evening, you're on the couch with the TV remote,
> your phone beside you. You use this streaming app at home; someone else set it up.
>
> **Setup:** The app is at `https://localhost:41111`. The TV is already signed in as
> you and ready to use. Start the TV tab at that address.
>
> **Tasks** (in order, all on the TV with the remote):
> - **E1 (TV):** Last night you started an episode of a show and stopped partway
>   through. Continue watching it.
> - **E2 (TV):** Turn on English subtitles.
> - **E3 (TV):** Switch the sound to German.
> - **E4 (TV):** You missed a line. Go back a few seconds.
> - **E5 (TV):** Stop watching and go back to the start screen.
> - **E6 (TV):** Mark the series *Harbor Lights* as a favourite, so you find it
>   again later.
> - **E7 (TV):** Look at the photos from the summer trip to the coast and flip
>   through a few.
>
> Report on E1–E7 when you're done, and leave the TV tab open: three phone tasks
> follow in a second message.

**Message 2** (`t3_thread_send`, after the E1–E7 report):

> Three phone tasks now.
>
> **Before them (not counted, not a task):** whoever set up the TV told you that
> choosing **Use as screen** at the top of the TV's start screen lets your phone
> send things to it. Go back to the start screen on the TV and do that with the
> remote.
>
> Your phone is a second tab at `https://127.0.0.1:41111` (that address is your
> phone; it's already signed in), sized as the phone (`iphone-14-pro-max`). Phone
> tasks, with taps; look at the TV tab to see what it does:
> - **E8 (phone):** Play the movie *Neon Harbor* on the TV, using your phone.
> - **E9 (phone):** Pause the movie on the TV from your phone, then let it continue.
> - **E10 (phone):** You're done for tonight. Stop the movie on the TV from your phone.
>
> Report on E8–E10 when you're done.

## Tasks

Budget = key presses (TV) or taps (phone), and time from the first input.
White-box state checks read the TV tab with `preview_evaluate` (`document.querySelector('video')`).

### E1 · TV · Continue the episode

- **Goal (user words):** Last night you started an episode of a show and stopped partway through. Continue watching it.
- **Done when:** S01E02 of *The Overlook Files* plays, `currentTime` within 3:10 ± 20 s.
- **Budget:** 4 keys, 20 s.
- **Edge scenarios:** Continue watching shows the progress bar; Back from the player
  lands on the start screen with focus on that card; a reload of the player page
  resumes again.

### E2 · TV · English subtitles

- **Goal:** Turn on English subtitles.
- **Done when:** an English text track is `showing` and a cue is on screen.
- **Budget:** 8 keys, 30 s.
- **Edge scenarios:** subtitles stay on after pause and play; off again from the
  same menu; the menu closes with Back without leaving the player.

### E3 · TV · German audio

- **Goal:** Switch the sound to German.
- **Done when:** the German audio track is the active one; the playhead moved less
  than 5 s back from where it was.
- **Budget:** 8 keys, 30 s.
- **Edge scenarios:** subtitles from E2 stay on; switch back to English; the
  network panel shows no failed segment requests during the switch.

### E4 · TV · Go back a few seconds

- **Goal:** You missed a line. Go back a few seconds.
- **Done when:** `currentTime` went back 5–30 s and plays on.
- **Budget:** 3 keys, 10 s.
- **Edge scenarios:** three presses in a row; rewinding near 0:05 stops at 0:00;
  the control bar shows while seeking.

### E5 · TV · Back to the start screen

- **Goal:** Stop watching and go back to the start screen.
- **Done when:** the library home (`/g/<gateway id>`, where `/` lands) shows, with the focus ring on an element.
- **Budget:** 3 keys, 10 s.
- **Edge scenarios:** Continue watching shows the new position; Back on the start
  screen doesn't blank the app or leave it.

### E6 · TV · Favourite a series

- **Goal:** Mark the series *Harbor Lights* as a favourite, so you find it again later.
- **Done when:** the Favorites row on the start screen shows *Harbor Lights*.
- **Budget:** 15 keys, 60 s.
- **Edge scenarios:** the heart's state survives a reload; un-favouriting removes the
  row on the next load; the heart's focus ring is visible.

### E7 · TV · Photos

- **Goal:** Look at the photos from the summer trip to the coast and flip through a few.
- **Done when:** the photo viewer shows a *Summer Coast* photo and has stepped at
  least twice.
- **Budget:** 15 keys, 60 s.
- **Edge scenarios:** *Panorama* (4096 px) fits the screen and loads a resized image
  (the request carries `maxWidth`); Back closes the viewer onto that photo in the
  grid; Back again reaches the albums.

### E8 · phone · Play on the TV

- **Goal:** Play the movie *Neon Harbor* on the TV, using your phone.
- **Done when:** the TV tab plays *Neon Harbor* (`video` not paused, `currentTime`
  rising); the phone shows a remote.
- **Budget:** 8 taps, 60 s.
- **Edge scenarios:** a second phone tab sees the same screen in Play on…; the
  screen's name is recognisable as the TV.

### E9 · phone · Pause and continue

- **Goal:** Pause the movie on the TV from your phone, then let it continue.
- **Done when:** the TV's `video` paused, then playing again from about the same spot.
- **Budget:** 4 taps, 20 s.
- **Edge scenarios:** a seek from the phone moves the TV's playhead; reloading the
  phone tab finds the remote again.

### E10 · phone · Stop for the night

- **Goal:** You're done for tonight. Stop the movie on the TV from your phone.
- **Done when:** the TV no longer plays (no `video`, or paused on a page that says
  it stopped); the phone's remote is closed or says so.
- **Budget:** 4 taps, 20 s.
- **Edge scenarios:** the TV's remote still works after (D-pad focus visible);
  *Neon Harbor* shows in Continue watching.

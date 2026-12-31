// The stack (startStack) + process helpers, shared by global-setup.ts, the specs
// and preview.ts. Every process logs to e2e/logs/<name>.log (uploaded by CI on
// failure; the preview's: e2e/.preview/logs) — the first place to look.
// Imports carry .ts: preview.ts runs this under plain Node (type stripping).
import {
  spawn,
  spawnSync,
  type ChildProcessWithoutNullStreams,
} from 'node:child_process'
import { createHash, createHmac } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import {
  GenericContainer,
  getContainerRuntimeClient,
  getReaper,
  ImageName,
  LABEL_TESTCONTAINERS_SESSION_ID,
  StartedNetwork,
  Wait,
} from 'testcontainers'
import { JELLYFIN_ADMIN, setupJellyfin } from './jellyfin.ts'
import { envVar, must } from './must.ts'

export const root = path.resolve(import.meta.dirname, '..')
export const logs =
  process.env.E2E_LOGS ?? path.join(import.meta.dirname, 'logs')

export type Proc = {
  proc: ChildProcessWithoutNullStreams
  stop: () => Promise<void>
}
/** Every process start() spawned: the preview kills them when it fails or stops. */
export const started: Proc[] = []

export function start(
  name: string,
  cmd: string,
  args: string[],
  opts: { cwd: string; env?: Record<string, string> },
): Proc {
  fs.mkdirSync(logs, { recursive: true })
  const log = fs.createWriteStream(path.join(logs, `${name}.log`), {
    flags: 'a',
  })
  const win = process.platform === 'win32'
  // detached on POSIX = own process group, so stop() takes children with it.
  const proc = spawn(cmd, args, {
    cwd: opts.cwd,
    env: { ...process.env, ...opts.env },
    detached: !win,
  })
  proc.stdout.pipe(log)
  proc.stderr.pipe(log)
  const stop = async () => {
    const pid = proc.pid // undefined: it never started
    if (pid === undefined || proc.exitCode !== null || proc.signalCode !== null)
      return
    const exited = new Promise((r) => proc.once('exit', r))
    if (win) spawnSync('taskkill', ['/T', '/F', '/PID', String(pid)])
    else process.kill(-pid, 'SIGTERM')
    await exited
  }
  started.push({ proc, stop })
  return { proc, stop }
}

/** Polls url until it answers 2xx; fails early if the process died. */
export async function waitHttp(
  url: string,
  p: Proc,
  timeoutMs = 120_000,
  headers: Record<string, string> = {},
) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    if (p.proc.exitCode !== null)
      throw new Error(
        `${url}: process exited ${p.proc.exitCode} (see e2e/logs)`,
      )
    try {
      if ((await fetch(url, { headers })).ok) return
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error(`${url}: not up after ${timeoutMs}ms (see e2e/logs)`)
}

export function freePort() {
  return new Promise<number>((resolve, reject) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo
      s.close(() => resolve(port))
    })
    s.on('error', reject)
  })
}

// In this checkout, not os.tmpdir(): global setup can empty it without touching
// another worktree's run, so a killed run's leftovers go with the next one here.
const stateRoot = path.join(import.meta.dirname, '.bin', 'state')

/** A fresh state dir for startGateway; it outlives the gateway (restarts reuse it). */
export function newStateDir() {
  fs.mkdirSync(stateRoot, { recursive: true })
  return fs.mkdtempSync(path.join(stateRoot, 'gateway-'))
}

/** Removes one state dir, or all of this checkout's. Never throws: cleanup fails no test. */
export function removeState(dir = stateRoot) {
  try {
    // Windows keeps a stopped process's files locked for a moment.
    fs.rmSync(dir, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    })
  } catch (e) {
    console.warn(`e2e state not removed: ${String(e)}`)
  }
}

/**
 * Runs the gateway binary built in global setup. stateDir survives stop/start
 * (that's the cert-swap step); the token is only needed for the first run.
 * managed: Jellyfin's wizard is left to the gateway (the preview), so no page login.
 */
export async function startGateway(
  stateDir: string,
  env: Record<string, string>,
  managed = false,
) {
  const port = await freePort()
  const pageUrl = `http://127.0.0.1:${port}`
  const gwEnv: Record<string, string> = {
    STREAMIQ_STATE_DIR: stateDir,
    STREAMIQ_PAGE_PORT: String(port),
    STREAMIQ_LAN_URL: pageUrl,
    ...env,
    STREAMIQ_ORIGIN: env.STREAMIQ_ORIGIN ?? envVar('E2E_JELLYFIN_URL'),
  }
  const p = process.env.E2E_GATEWAY_IMAGE
    ? await dockerGateway(process.env.E2E_GATEWAY_IMAGE, port, gwEnv)
    : start(`gateway-${port}`, envVar('E2E_GATEWAY_BIN'), [], {
        cwd: root,
        env: gwEnv,
      })
  // A containerized gateway sees the host as a LAN client, not loopback: sign in
  // with the page token, as a person on another device does.
  const headers: Record<string, string> = {}
  let pageCookie: { name: string; value: string; url: string } | undefined
  if (process.env.E2E_GATEWAY_IMAGE) {
    const file = path.join(stateDir, 'page-token')
    for (const end = Date.now() + 120_000; !fs.existsSync(file);) {
      if (Date.now() > end || p.proc.exitCode !== null)
        throw new Error(`${file}: not written (see e2e/logs)`)
      await new Promise((r) => setTimeout(r, 500))
    }
    pageCookie = {
      name: 'streamiq_page',
      value: fs.readFileSync(file, 'utf8').trim(),
      url: pageUrl,
    }
    headers.Cookie = `${pageCookie.name}=${pageCookie.value}`
  }
  await waitHttp(pageUrl, p, undefined, headers)
  // First start: connect Jellyfin the way a person does, with an admin login on
  // the local page; the gateway keeps only its viewer token (state/jellyfin.json).
  if (!managed && !fs.existsSync(path.join(stateDir, 'jellyfin.json'))) {
    const res = await fetch(pageUrl + '/jellyfin/login', {
      method: 'POST',
      headers: { Origin: pageUrl, ...headers },
      body: new URLSearchParams(JELLYFIN_ADMIN),
      redirect: 'manual',
    })
    if (res.status !== 303) {
      throw new Error(
        `gateway Jellyfin login: HTTP ${res.status} ${await res.text()}`,
      )
    }
  }
  return { ...p, pageUrl, pageCookie, stateDir }
}

/** The admin the gateway's wizard bootstrap created on its managed Jellyfin
 * (state/jellyfin.json), once it ran: Jellyfin answers its first poll only
 * after its boot. */
export async function gatewayAdmin(gateway: { stateDir: string } & Proc) {
  const file = path.join(gateway.stateDir, 'jellyfin.json')
  for (const end = Date.now() + 5 * 60_000; ;) {
    try {
      const c = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (c.password)
        return { user: c.user as string, pw: c.password as string }
    } catch {
      // not written yet
    }
    if (Date.now() > end || gateway.proc.exitCode !== null)
      throw new Error(`${file}: no admin (see e2e/logs)`)
    await new Promise((r) => setTimeout(r, 1000))
  }
}

/**
 * E2E_GATEWAY_IMAGE=streamiq-gateway:dev runs the gateway as the install does: in
 * a container on a bridge network, ICE through one published UDP port with the
 * host's address advertised (sessions.NewAPI). Same port number both sides —
 * the advertised candidate carries the container-side port.
 */
async function dockerGateway(
  image: string,
  port: number,
  env: Record<string, string>,
): Promise<Proc> {
  const name = `streamiq-e2e-gateway-${port}`
  const icePort = String(await freePort())
  const turnUser = `${Math.floor(Date.now() / 1000) + 3600}:e2e-gateway`
  const viaHost = (u: string) =>
    u.replace(/\/\/(127\.0\.0\.1|localhost)\b/, '//host.docker.internal')
  const vars = {
    ...env,
    STREAMIQ_STATE_DIR: '/state',
    STREAMIQ_PAGE_PORT: '8097',
    STREAMIQ_ICE_PORT: icePort,
    STREAMIQ_API_URL: viaHost(env.STREAMIQ_API_URL),
    STREAMIQ_ORIGIN: viaHost(env.STREAMIQ_ORIGIN),
    // Harness-only: the e2e coturn advertises 127.0.0.1 relay addresses,
    // which inside the container mean the container. The gateway allocates on
    // the same coturn instead, so coturn relays to itself. Real TURN
    // (Cloudflare) has public addresses and needs none of this.
    // TURN REST creds for coturn's --static-auth-secret=e2e, valid 1 h.
    STREAMIQ_ICE_URLS: `turn:host.docker.internal:${process.env.E2E_TURN_PORT}?transport=udp`,
    STREAMIQ_ICE_USERNAME: turnUser,
    STREAMIQ_ICE_CREDENTIAL: createHmac('sha1', 'e2e')
      .update(turnUser)
      .digest('base64'),
  }
  const p = start(
    `gateway-${port}`,
    'docker',
    [
      'run',
      '--rm',
      '--name',
      name,
      '--add-host',
      'host.docker.internal:host-gateway', // Linux CI; Docker Desktop has it
      ...(process.getuid ? ['--user', String(process.getuid())] : []), // bind-mounted state dir
      '-v',
      `${env.STREAMIQ_STATE_DIR}:/state`,
      '-p',
      `127.0.0.1:${port}:8097`,
      '-p',
      `127.0.0.1:${icePort}:${icePort}/udp`,
      ...Object.entries(vars).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
      image,
    ],
    { cwd: root },
  )
  return {
    proc: p.proc,
    stop: async () => {
      spawnSync('docker', ['rm', '-f', name]) // killing the CLI doesn't stop the container
      await p.stop()
    },
  }
}

// Image pins live in docker-compose.yml (one source of truth, never `latest`);
// the jail's forwarder in the shipped Jellyfin compose.
const pin = (name: string, file = 'docker-compose.yml') =>
  must(
    fs
      .readFileSync(path.join(root, file), 'utf8')
      .match(new RegExp(`image: (${name}:\\S+)`)),
    `${name} image pin in ${file}`,
  )[1]

export type StackOptions = {
  /** Build output (API + gateway binary), per checkout and per user (e2e,
   *  preview): on Windows a running copy locks its files. */
  dir: string
  /** Serve the app over HTTPS on all interfaces with the API + auth emulator
   *  proxied to the same origin (vite.preview.config.ts). PEM file paths. */
  lan?: { port: number; cert: string; key: string }
  /** Also mount the repo's dev-media/ into Jellyfin's library (must exist). */
  media?: boolean
  /** Also mount this dir's movies/, each series in its shows/ and its photos/
   *  at /photos (the preview's extra media, preview-seed.ts). */
  extraMedia?: string
  /** Docker label on every container (the preview's `down` removes by it). */
  label?: string
  /** Give Jellyfin all NVIDIA GPUs (`--gpus all`); the gateway turns NVENC on. */
  nvenc?: boolean
  /** Leave Jellyfin's setup wizard to the gateway (the preview, as an install
   *  does): no setup here; the caller adds the libraries (addLibraries). */
  managed?: boolean
  /** How many Jellyfins start with the stack (default 1; their URLs go to
   *  E2E_JELLYFIN_URLS). The e2e: one per worker in CI, else 0 and a worker
   *  starts its own on first use (fixtures.ts). */
  jellyfins?: number
}

const secs = (ms: number) => (ms / 1000).toFixed(1)
const T0 = Date.now() // module load ≈ global setup's start
/**
 * One line when a start-up task ends, so the CI log attributes every second of
 * global setup: its own time and the time since setup began.
 */
export function timed<T>(name: string, task: Promise<T>): Promise<T> {
  const t = Date.now()
  return task.then((v) => {
    const now = Date.now()
    console.log(
      `${new Date(now).toISOString()} setup: ${name} ${secs(now - t)}s (at ${secs(now - T0)}s)`,
    )
    return v
  })
}

/** Runs a command to its end without blocking the event loop (the builds). */
function run(
  cmd: string,
  args: string[],
  cwd: string,
  env?: Record<string, string>,
) {
  return new Promise<void>((resolve, reject) => {
    const p = spawn(cmd, args, {
      cwd,
      stdio: 'inherit',
      env: { ...process.env, ...env },
    })
    p.on('error', reject)
    p.on('exit', (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`${cmd} ${args.join(' ')}: exit ${code}`)),
    )
  })
}

// Fixture media, made by Jellyfin's own ffmpeg (no host ffmpeg in CI) into /out,
// one folder per movie: a 30 s H.264 clip with two AAC tracks (English 440 Hz,
// German 880 Hz: the audio menu) + an English sidecar subtitle. Auto audio: a clip
// whose default is MP2 (never probed), the second AAC in the same language; it
// sorts after the main clip, the first movie other steps take. HEVC + AC3:
// compatible mode transcodes it. The series: gen-test-media.sh's own script.
const FFMPEG = '/usr/lib/jellyfin-ffmpeg/ffmpeg'
// Photos (a Photos library): an album with a wide, a tall and a square photo,
// a sub-folder and a clip (videos are hidden), and an empty folder (a folder
// tile without a cover). Not a folder with only a clip: next to the album,
// Jellyfin 12.4's scan then never ends, at full CPU.
const PHOTOS = [
  ['Album/Wide.jpg', '1600x800'],
  ['Album/Tall.jpg', '600x900'],
  ['Album/Square.png', '400x400'],
  ['Album/Inner/Deep.jpg', '800x600'],
]
// bitexact: no "Lavc…" JPEG comment, which Jellyfin shows as the overview.
const still = (file: string, size: string) =>
  `mkdir -p "$(dirname '/out/photos/${file}')" && ${FFMPEG} -loglevel error -y ` +
  `-f lavfi -i testsrc=size=${size}:rate=1 -frames:v 1 -flags:v +bitexact '/out/photos/${file}'`
const clip = (file: string) =>
  `mkdir -p "$(dirname '/out/photos/${file}')" && ${FFMPEG} -loglevel error -y ` +
  `-f lavfi -i testsrc=duration=2:size=320x180:rate=10 -c:v libx264 -pix_fmt yuv420p '/out/photos/${file}'`
const ENCODE =
  'D="/out/media/streamiq e2e clip" && mkdir -p "$D" && ' +
  `${FFMPEG} -loglevel error -y ` +
  '-f lavfi -i testsrc=duration=30:size=640x360:rate=30 -f lavfi -i sine=frequency=440:duration=30 ' +
  '-f lavfi -i sine=frequency=880:duration=30 -map 0:v -map 1:a -map 2:a ' +
  '-c:v libx264 -pix_fmt yuv420p -c:a aac -shortest -metadata:s:a:0 language=eng -metadata:s:a:1 language=deu ' +
  '-metadata title="streamiq e2e clip" "$D/streamiq e2e clip.mp4" && ' +
  `printf '1\\n00:00:00,000 --> 00:00:30,000\\nstreamiq e2e subtitle\\n' > "$D/streamiq e2e clip.en.srt" && ` +
  'D="/out/media/streamiq e2e mp2 default" && mkdir -p "$D" && ' +
  `${FFMPEG} -loglevel error -y ` +
  '-f lavfi -i testsrc=duration=30:size=640x360:rate=30 -f lavfi -i sine=frequency=440:duration=30 ' +
  '-f lavfi -i sine=frequency=880:duration=30 -map 0:v -map 1:a -map 2:a ' +
  '-c:v libx264 -pix_fmt yuv420p -c:a:0 mp2 -c:a:1 aac -shortest -metadata:s:a language=eng ' +
  '-metadata title="streamiq e2e mp2 default" "$D/streamiq e2e mp2 default.mkv" && ' +
  // Long enough to see the back buffer trimmed; a keyframe every 3 s gives
  // Jellyfin's 6 s segments (x264's default 25 s makes 25 s ones).
  'D="/out/media/streamiq e2e long" && mkdir -p "$D" && ' +
  `${FFMPEG} -loglevel error -y ` +
  '-f lavfi -i testsrc=duration=120:size=320x180:rate=10 -f lavfi -i sine=frequency=440:duration=120 ' +
  '-c:v libx264 -g 30 -pix_fmt yuv420p -c:a aac -shortest ' +
  '-metadata title="streamiq e2e long" "$D/streamiq e2e long.mp4" && ' +
  'D="/out/media/streamiq e2e hevc ac3" && mkdir -p "$D" && ' +
  `${FFMPEG} -loglevel error -y ` +
  '-f lavfi -i testsrc=duration=5:size=320x180:rate=30 -f lavfi -i sine=frequency=440:duration=5 ' +
  '-c:v libx265 -pix_fmt yuv420p -c:a ac3 -shortest ' +
  '-metadata title="streamiq e2e hevc ac3" "$D/streamiq e2e hevc ac3.mkv" && ' +
  `FFMPEG=${FFMPEG} sh /scripts/gen-test-series.sh /out/shows && ` +
  [
    ...PHOTOS.map(([f, size]) => still(f, size)),
    clip('Album/clip.mp4'),
    `mkdir -p '/out/photos/Empty/Nothing'`,
  ].join(' && ')

let media: Promise<string> | undefined
/** The fixture media (ENCODE), once per checkout in e2e/.bin (encodeOnce). */
export function fixtureMedia() {
  return (media ??= encodeOnce(
    path.join(import.meta.dirname, '.bin'),
    'media',
    ENCODE,
    fs.readFileSync(path.join(root, 'scripts', 'gen-test-series.sh'), 'utf8'),
  ))
}

/**
 * <base>/<name>-<hash>: what `script` writes to /out, run once in a one-off
 * container of the pinned Jellyfin image (its ffmpeg; /scripts = the repo's
 * scripts/) and cached under a hash of the image, the script and `inputs` (files
 * it reads). ponytail: old caches stay until deleted (a few MB each).
 */
export async function encodeOnce(
  base: string,
  name: string,
  script: string,
  inputs = '',
) {
  const image = pin('jellyfin/jellyfin')
  const hash = createHash('sha256')
    .update(image)
    .update(script)
    .update(inputs)
    .digest('hex')
    .slice(0, 12)
  const dir = path.join(base, `${name}-${hash}`)
  if (fs.existsSync(dir)) return dir
  // Into a temp dir, then one rename: a concurrent run never sees half a cache.
  const tmp = `${dir}-${process.pid}`
  fs.rmSync(tmp, { recursive: true, force: true })
  fs.mkdirSync(tmp, { recursive: true })
  // A file, not `sh -c`: Windows caps a command line at 32K characters.
  fs.writeFileSync(path.join(tmp, '.encode.sh'), script)
  const encode = run(
    'docker',
    [
      'run',
      '--rm',
      ...(process.getuid ? ['--user', String(process.getuid())] : []), // host-owned output
      '-v',
      `${tmp}:/out`,
      '-v',
      `${path.join(root, 'scripts')}:/scripts:ro`,
      '--entrypoint',
      'sh',
      image,
      '-c',
      'sh /out/.encode.sh && rm /out/.encode.sh',
    ],
    root,
  )
  await encode.catch((e) => {
    fs.rmSync(tmp, { recursive: true, force: true }) // no half-encoded leftover
    throw e
  })
  try {
    fs.renameSync(tmp, dir)
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true })
    if (!fs.existsSync(dir)) throw e // else another run made it first
  }
  return dir
}

// tmpfs over every VOLUME the image declares, so no run leaves an anonymous
// volume behind (stop() removes them, but Ryuk's reaping after a crash or
// Ctrl+C doesn't). Jellyfin's transcodes (/cache) land in RAM too, so not in
// the preview (startJellyfin: named volumes instead).
const NO_VOLUMES = {
  postgres: { '/var/lib/postgresql': 'rw' },
  'jellyfin/jellyfin': { '/config': 'rw', '/cache': 'rw' },
  'coturn/coturn': { '/var/lib/coturn': 'rw' },
}

/**
 * Firebase emulator image (dev/firebase, same as the Go API tests, scripts/test-api.sh, which
 * tags it the same way): tagged with a hash of its inputs and built only when
 * that tag is missing, so runs reuse it instead of leaving a dangling 825 MB
 * build behind each time. Never deleted, so concurrent runs can share it.
 */
async function emulatorImage() {
  const dir = path.join(root, 'dev', 'firebase')
  const hash = createHash('sha256')
  for (const f of ['Dockerfile', 'firebase.json'])
    hash.update(fs.readFileSync(path.join(dir, f)))
  const tag = `streamiq-firebase-emulator:${hash.digest('hex').slice(0, 12)}`
  const client = await getContainerRuntimeClient()
  if (!(await client.image.exists(ImageName.fromString(tag))))
    await GenericContainer.fromDockerfile(dir).build(tag, {
      deleteOnExit: false,
    })
  return new GenericContainer(tag)
}

/**
 * Jellyfin with the fixture media and its libraries (setupJellyfin): the slow part
 * of the stack: in CI global setup starts one per worker, locally a worker starts
 * its own when a spec asks (fixtures.ts). Managed: wizard not done, for one
 * gateway to set up; its caller adds the libraries (addLibraries).
 */
export async function startJellyfin(
  o: Partial<StackOptions> = {},
  labeled = (c: GenericContainer) => c,
  name = 'jellyfin',
) {
  // One line per step, so the CI log shows where the time goes.
  const t0 = Date.now()
  let last = t0
  const step = (s: string) => {
    const now = Date.now()
    console.log(
      `${new Date(now).toISOString()} ${name}: ${s} ${secs(now - last)}s (total ${secs(now - t0)}s)`,
    )
    last = now
  }
  const cache = await fixtureMedia()
  step('media')
  const jail = await jailNetwork(o.label)
  const jellyfinContainer = labeled(
    new GenericContainer(pin('jellyfin/jellyfin'))
      // No network alias: with one, testcontainers starts it on the default
      // bridge (online) and only then joins it to the jail.
      .withNetworkMode(jail.getName())
      .withName(`${jail.getName()}-jellyfin`)
      .withCopyDirectoriesToContainer([
        { source: path.join(cache, 'media'), target: '/media' },
        { source: path.join(cache, 'shows'), target: '/shows' },
        { source: path.join(cache, 'photos'), target: '/e2e-photos' },
      ]),
  )
  // Not in the preview: a long 4K stream keeps GBs of segments in /cache.
  if (!o.label) jellyfinContainer.withTmpFs(NO_VOLUMES['jellyfin/jellyfin'])
  // A transcode's ffmpeg takes every core; with a Jellyfin per worker the spikes
  // stack and timing specs flake. The preview's 4K device tests need the CPU.
  if (!o.label) jellyfinContainer.withResourcesQuota({ cpu: 2 })
  if (o.nvenc) {
    // ponytail: testcontainers has no GPU option, so set Docker's DeviceRequests
    // on its protected hostConfig. If testcontainers renames it, this is a silent
    // no-op (NVENC on, no GPU: every transcode fails); the nvidia-smi check
    // below fails the start instead.
    const c = jellyfinContainer as unknown as { hostConfig: object }
    c.hostConfig = {
      ...c.hostConfig,
      DeviceRequests: [
        { Driver: 'nvidia', Count: -1, Capabilities: [['gpu']] },
      ],
    }
  }
  // One withBindMounts call: each call replaces the last one's mounts.
  const binds: { source: string; target: string; mode: 'ro' | 'rw' }[] = []
  // The preview's VOLUMEs are named after it, so its next up/down removes them
  // (preview.ts, by this prefix) even when Ryuk reaped the container, which
  // keeps anonymous volumes.
  if (o.label)
    for (const v of Object.keys(NO_VOLUMES['jellyfin/jellyfin']))
      binds.push({
        source: `streamiq-preview-${o.label}-${name.replace(/\W/g, '')}${v.replace('/', '-')}`,
        target: v,
        mode: 'rw',
      })
  if (o.media) {
    const media = path.join(root, 'dev-media')
    if (!fs.existsSync(media))
      throw new Error(`${media} missing (bash scripts/gen-test-media.sh)`)
    binds.push({ source: media, target: '/media/dev-media', mode: 'ro' })
  }
  if (o.extraMedia) {
    binds.push({
      source: path.join(o.extraMedia, 'movies'),
      target: '/media/preview',
      mode: 'ro',
    })
    // One mount per series: Jellyfin takes each folder under /shows as a series.
    const shows = path.join(o.extraMedia, 'shows')
    for (const s of fs.readdirSync(shows))
      binds.push({
        source: path.join(shows, s),
        target: `/shows/${s}`,
        mode: 'ro',
      })
    binds.push({
      source: path.join(o.extraMedia, 'photos'),
      target: '/photos',
      mode: 'ro',
    })
  }
  jellyfinContainer.withBindMounts(binds)
  const [jellyfin, forwarder] = await Promise.all([
    jellyfinContainer.start(),
    startForwarder(jail, labeled),
  ])
  step('start')
  const url = `http://${forwarder.getHost()}:${forwarder.getMappedPort(8096)}`
  if (o.nvenc) {
    // The GPU really is in the container.
    const r = await jellyfin.exec(['nvidia-smi', '-L'])
    if (r.exitCode !== 0) throw new Error(`nvidia-smi: ${r.output}`)
  }
  if (!o.managed) await setupJellyfin(url, step)

  if (!o.managed) process.env.E2E_JELLYFIN_URL = url // a managed one belongs to one gateway: its caller passes STREAMIQ_ORIGIN
  return {
    url,
    async stop() {
      await Promise.all([jellyfin.stop(), forwarder.stop()])
      await jail.stop()
    },
  }
}

const JAIL = 'gateway/install/jellyfin-compose.yml'

/** The shipped offline jail's network (`internal`: no way out). Made by hand:
 * testcontainers' Network is bridge only. Its Ryuk label reaps it after a crash,
 * the preview's label lets `down` remove it. */
async function jailNetwork(label?: string) {
  const client = await getContainerRuntimeClient()
  const name = `streamiq-jail-${Math.random().toString(36).slice(2, 10)}`
  const network = await client.network.create({
    Name: name,
    Internal: true,
    Labels: {
      [LABEL_TESTCONTAINERS_SESSION_ID]: (await getReaper(client)).sessionId,
      ...(label && { 'streamiq.preview': label }),
    },
  })
  return new StartedNetwork(client, name, network)
}

/** The jail's only way in, as shipped: socat on the default network (its port
 * published) and the jail. */
async function startForwarder(
  jail: StartedNetwork,
  labeled: (c: GenericContainer) => GenericContainer,
) {
  const forwarder = await labeled(
    new GenericContainer(pin('alpine/socat', JAIL))
      .withCommand([
        'tcp-listen:8096,fork,reuseaddr',
        `tcp-connect:${jail.getName()}-jellyfin:8096`,
      ])
      .withExposedPorts(8096),
  ).start()
  const client = await getContainerRuntimeClient()
  await client.network
    .getById(jail.getId())
    .connect({ Container: forwarder.getId() }) // testcontainers: one network per container
  return forwarder
}

/**
 * Starts the whole stack hermetically: random ports everywhere (but lan.port),
 * so it runs next to a live `dev.ps1` stack, other worktrees, and in CI alike.
 * Sets the E2E_* env vars that startGateway() and the specs read.
 */
export async function startStack(o: StackOptions) {
  fs.rmSync(logs, { recursive: true, force: true })
  fs.mkdirSync(logs, { recursive: true })
  const labeled = (c: GenericContainer) =>
    o.label ? c.withLabels({ 'streamiq.preview': o.label }) : c

  const goApiBin = path.join(
    o.dir,
    `streamiq-e2e-api${process.platform === 'win32' ? '.exe' : ''}`,
  )
  const n = o.jellyfins ?? 1
  const jellyfins = Promise.all(
    Array.from({ length: n }, (_, i) =>
      startJellyfin(o, labeled, n > 1 ? `jellyfin ${i}` : 'jellyfin'),
    ),
  )
  jellyfins.catch(() => {}) // rejects at its await below
  const [pg, firebase, { coturn, turnPort }] = await Promise.all([
    timed(
      'postgres',
      labeled(
        new GenericContainer(pin('postgres'))
          .withEnvironment({
            POSTGRES_USER: 'streamiq',
            POSTGRES_PASSWORD: 'dev',
            POSTGRES_DB: 'streamiq',
          })
          .withExposedPorts(5432)
          .withTmpFs(NO_VOLUMES.postgres)
          // Twice: the init run restarts the server once before it's really ready.
          .withWaitStrategy(
            Wait.forLogMessage(
              /database system is ready to accept connections/,
              2,
            ),
          ),
      ).start(),
    ),
    timed('emulator image', emulatorImage()).then((firebaseImage) =>
      timed(
        'emulator start',
        labeled(
          firebaseImage
            .withCopyFilesToContainer([
              {
                source: path.join(root, 'dev', 'firebase', 'firebase.json'),
                target: '/app/firebase.json',
              },
            ])
            .withWorkingDir('/app')
            .withCommand([
              'firebase',
              'emulators:start',
              '--only',
              'auth',
              '--project',
              'demo-streamiq',
            ])
            .withExposedPorts(9099)
            .withWaitStrategy(Wait.forLogMessage('All emulators ready')),
        ).start(),
      ),
    ),
    timed('coturn', startCoturn(labeled)),
    // Build while the containers boot.
    timed(
      'go build',
      (async () => {
        const exe = process.platform === 'win32' ? '.exe' : ''
        const bin = path.join(o.dir, `streamiq-e2e-gateway${exe}`)
        fs.mkdirSync(path.dirname(bin), { recursive: true })
        await run(
          'go',
          ['build', '-o', bin, './cmd/gateway'],
          path.join(root, 'gateway'),
        )
        await run('go', ['build', '-o', goApiBin, './api/cmd/api'], root)
        process.env.E2E_GATEWAY_BIN = bin
      })(),
    ),
  ])

  process.env.E2E_TURN_PORT = String(turnPort) // stack.ts: Docker-gateway mode
  const emulator = `http://${firebase.getHost()}:${firebase.getMappedPort(9099)}`
  const apiPort = await freePort()
  const api = `http://127.0.0.1:${apiPort}`
  // The e2e app is the production build, served by the API with the build's
  // CSP (front.go), as users get it. The LAN preview stays on `vite dev`:
  // HTTPS on all interfaces, API + emulator proxied (vite.preview.config.ts).
  const web = path.join(o.dir, 'web')
  if (!o.lan)
    await timed(
      'vite build',
      run(
        process.execPath,
        [
          'node_modules/vite/bin/vite.js',
          'build',
          '--outDir',
          web,
          '--emptyOutDir',
          '--logLevel',
          'warn',
        ],
        path.join(root, 'frontend'),
        // VITE_API_URL empty = same origin, even when the shell exports one.
        { VITE_FIREBASE_AUTH_EMULATOR: emulator, VITE_API_URL: '' },
      ),
    )
  const app = o.lan ? `https://localhost:${o.lan.port}` : api
  process.env.E2E_APP_URL = app
  process.env.E2E_API_URL = api // helpers.ts: users + invites over the API
  process.env.E2E_EMULATOR_URL = emulator
  const db = { host: pg.getHost(), port: pg.getMappedPort(5432) }
  const apiProc = start('api', goApiBin, [], {
    cwd: root,
    env: {
      STREAMIQ_API_ADDR: `127.0.0.1:${apiPort}`,
      DATABASE_URL: `postgres://streamiq:dev@${db.host}:${db.port}/streamiq`,
      STREAMIQ_APP_DB_PASSWORD: 'e2e',
      STREAMIQ_ENV: 'development',
      FIREBASE_AUTH_EMULATOR_HOST: new URL(emulator).host,
      FIREBASE_PROJECT_ID: 'demo-streamiq',
      // LAN: the proxy drops Origin (a same-origin app), so CORS never applies.
      CORS_ORIGINS: app,
      ...(!o.lan && { STREAMIQ_WEB_DIR: web }),
      // The broker mints per-session creds from these (dev path; prod: Cloudflare).
      STREAMIQ_TURN_URLS: `turn:127.0.0.1:${turnPort}?transport=udp`,
      STREAMIQ_TURN_SECRET: 'e2e',
      // Every test signals, enrolls and makes households and invites from
      // 127.0.0.1, all workers on one per-IP budget: a 429'd broker socket hangs a test.
      STREAMIQ_SIGNALING_PER_MINUTE: '100000',
    },
  })
  const goApi = timed('api', waitHttp(`${api}/healthz`, apiProc))
  goApi.catch(() => {}) // rejects at its await below

  const vite =
    o.lan &&
    start(
      'vite',
      process.execPath,
      [
        'node_modules/vite/bin/vite.js',
        '--config',
        path.join(import.meta.dirname, 'vite.preview.config.ts'),
        '--host',
        '0.0.0.0',
        '--port',
        String(o.lan.port),
        '--strictPort',
      ],
      {
        cwd: path.join(root, 'frontend'),
        env: {
          PREVIEW_API: api,
          PREVIEW_AUTH: emulator,
          PREVIEW_CERT: o.lan.cert,
          PREVIEW_KEY: o.lan.key,
        },
      },
    )
  const procs = vite ? [apiProc, vite] : [apiProc]

  const [js] = await Promise.all([
    timed('jellyfins', jellyfins), // their start ran alongside everything above
    goApi,
    // The caller trusts the self-signed cert (NODE_EXTRA_CA_CERTS).
    vite &&
      timed('vite', waitHttp(app.replace('localhost', '127.0.0.1'), vite)),
  ])
  process.env.E2E_JELLYFIN_URLS = js.map((j) => j.url).join(',') // fixtures.ts

  return {
    app,
    api,
    emulator,
    procs,
    async stop() {
      await Promise.all(procs.map((p) => p.stop()))
      // Ryuk reaps the containers even if this never runs (crash, Ctrl+C).
      await Promise.all([
        pg.stop(),
        firebase.stop(),
        ...js.map((j) => j.stop()),
        coturn.stop(),
      ])
    },
  }
}

// TURN for every tunnel (each side allocates; the forced-relay steps use it). Host port must equal container port: coturn
// advertises 127.0.0.1 (--external-ip). Random base per run (not fixed) so
// concurrent runs from other worktrees don't collide; retry on a taken port.
async function startCoturn(labeled: (c: GenericContainer) => GenericContainer) {
  for (let attempt = 1; ; attempt++) {
    const turnPort = 20000 + Math.floor(Math.random() * 20000) // below Windows' ephemeral range; a clash anywhere is a bind error → retry
    // One relay port per allocation, and every tunnel's browser and gateway allocate:
    // 5 ran out with 3 copies of one long multi-tunnel spec in parallel (508 Cannot create socket).
    const relayPorts = Array.from({ length: 50 }, (_, i) => turnPort + 1 + i)
    const hex = turnPort.toString(16).toUpperCase().padStart(4, '0')
    const fixed = (port: number, protocol: 'tcp' | 'udp') => ({
      container: port,
      host: port,
      protocol,
    })
    try {
      const coturn = await labeled(
        new GenericContainer(pin('coturn/coturn'))
          .withTmpFs(NO_VOLUMES['coturn/coturn'])
          .withCommand([
            'turnserver',
            '-n',
            // TURN REST creds (expiring HMAC), same scheme the API mints per session.
            '--use-auth-secret',
            '--static-auth-secret=e2e',
            '--realm',
            'streamiq.e2e',
            '--listening-port',
            String(turnPort),
            '--min-port',
            String(relayPorts[0]),
            '--max-port',
            String(relayPorts.at(-1)),
            '--external-ip=127.0.0.1',
            '--verbose',
          ])
          .withExposedPorts(
            fixed(turnPort, 'tcp'),
            fixed(turnPort, 'udp'),
            ...relayPorts.map((p) => fixed(p, 'udp')),
          )
          .withLogConsumer((stream) =>
            stream.pipe(fs.createWriteStream(path.join(logs, 'coturn.log'))),
          )
          // Ready = TCP listener up (/proc/net/tcp lists ports in hex). Not a log line: coturn
          // block-buffers stdout without a TTY, so its log arrives in 4 KB chunks.
          .withHealthCheck({
            test: ['CMD-SHELL', `grep -q ':${hex} ' /proc/net/tcp`],
            interval: 500, // ms
            retries: 60,
          })
          .withWaitStrategy(Wait.forHealthCheck()),
      ).start()
      return { coturn, turnPort }
    } catch (e) {
      if (attempt >= 5 || !/already allocated|bind|excluded/i.test(String(e)))
        throw e
    }
  }
}

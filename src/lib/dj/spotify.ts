/**
 * Spotify Web API, for importing playlists only. Cue never plays Spotify
 * audio: imported playlists are matched to the music on this device (see
 * spotify-match.ts).
 *
 * Login uses the authorization code flow with PKCE, so there is no client
 * secret and no server. Tokens stay in this browser's localStorage.
 *
 * Spotify rules for apps in the free (Personal) tier, as of 2026:
 * - The app's owner needs Premium; up to 5 more users can be added in the
 *   Spotify dashboard's User Management.
 * - Redirect URIs cannot use "localhost": register http://127.0.0.1:3000/app
 *   and open Cue at that address.
 * - Tracks are only listed for playlists you own (other playlists 403/404).
 */

const AUTH = "https://accounts.spotify.com"
const API = "https://api.spotify.com/v1"
const SCOPES = [
  "playlist-read-private",
  "playlist-read-collaborative",
  "user-library-read",
].join(" ")
const STORE = "cue-spotify"
const PENDING = "cue-spotify-login"

type Stored = {
  clientId?: string
  token?: { access: string; refresh: string; expiresAt: number }
}

const read = (): Stored => {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? "{}") as Stored
  } catch {
    return {}
  }
}
const write = (next: Stored) =>
  localStorage.setItem(STORE, JSON.stringify(next))

/** Where Spotify sends you back after login; register it in the dashboard. */
export const spotifyRedirectUri = () => `${location.origin}/app`

/** True when the page is open at an address Spotify accepts for login. */
export const spotifyAddressAllowed = () =>
  location.hostname !== "localhost" &&
  (location.protocol === "https:" || location.hostname === "127.0.0.1")

const envClientId = (): string =>
  (import.meta.env.VITE_SPOTIFY_CLIENT_ID as string | undefined)?.trim() ?? ""

/** The Client ID from VITE_SPOTIFY_CLIENT_ID, or the one you entered. */
export const spotifyClientId = () => envClientId() || read().clientId || ""
export const spotifyClientIdFromEnv = () => !!envClientId()
export const setSpotifyClientId = (clientId: string) =>
  write({ ...read(), clientId: clientId.trim(), token: undefined })

export const spotifyConnected = () => !!read().token
export const disconnectSpotify = () => {
  cache.clear()
  write({ ...read(), token: undefined })
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
const randomString = (length: number) => {
  const chars =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~"
  return Array.from(
    crypto.getRandomValues(new Uint8Array(length)),
    (v) => chars[v % chars.length]
  ).join("")
}

/** Leaves the page for Spotify's login; it returns to /app with a code. */
export async function startSpotifyLogin() {
  const clientId = spotifyClientId()
  if (!clientId) throw new Error("Add your Spotify Client ID first.")
  const verifier = randomString(64)
  const state = randomString(16)
  const challenge = base64url(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))
    )
  )
  sessionStorage.setItem(PENDING, JSON.stringify({ verifier, state, clientId }))
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    scope: SCOPES,
    redirect_uri: spotifyRedirectUri(),
    code_challenge_method: "S256",
    code_challenge: challenge,
    state,
  })
  location.assign(`${AUTH}/authorize?${params}`)
}

async function requestToken(body: Record<string, string>) {
  const response = await fetch(`${AUTH}/api/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
  })
  const data = (await response.json().catch(() => ({}))) as {
    access_token?: string
    refresh_token?: string
    expires_in?: number
    error_description?: string
    error?: string
  }
  if (!response.ok || !data.access_token)
    throw new Error(
      data.error_description ??
        data.error ??
        `Spotify login failed (${response.status}).`
    )
  return data as {
    access_token: string
    refresh_token?: string
    expires_in: number
  }
}

/**
 * Finishes a login when the page was opened by Spotify's redirect. Returns
 * "none" when this page load is not a Spotify return.
 */
export async function finishSpotifyLogin(): Promise<
  "none" | "connected" | { error: string }
> {
  const url = new URL(location.href)
  const state = url.searchParams.get("state")
  const pendingRaw = sessionStorage.getItem(PENDING)
  if (!state || !pendingRaw) return "none"
  const pending = JSON.parse(pendingRaw) as {
    verifier: string
    state: string
    clientId: string
  }
  if (pending.state !== state) return "none"
  sessionStorage.removeItem(PENDING)
  const code = url.searchParams.get("code")
  const denied = url.searchParams.get("error")
  for (const key of ["code", "state", "error"]) url.searchParams.delete(key)
  history.replaceState(history.state, "", url)
  if (!code)
    return {
      error:
        denied === "access_denied"
          ? "Spotify login was cancelled."
          : `Spotify login failed${denied ? ` (${denied})` : ""}.`,
    }
  try {
    const token = await requestToken({
      grant_type: "authorization_code",
      code,
      redirect_uri: spotifyRedirectUri(),
      client_id: pending.clientId,
      code_verifier: pending.verifier,
    })
    write({
      ...read(),
      token: {
        access: token.access_token,
        refresh: token.refresh_token ?? "",
        expiresAt: Date.now() + token.expires_in * 1000,
      },
    })
    return "connected"
  } catch (error) {
    return { error: (error as Error).message }
  }
}

async function accessToken(force = false) {
  const stored = read()
  if (!stored.token) throw new SpotifyAuthError()
  if (!force && stored.token.expiresAt - Date.now() > 60_000)
    return stored.token.access
  if (!stored.token.refresh) throw new SpotifyAuthError()
  try {
    const token = await requestToken({
      grant_type: "refresh_token",
      refresh_token: stored.token.refresh,
      client_id: spotifyClientId(),
    })
    write({
      ...stored,
      token: {
        access: token.access_token,
        refresh: token.refresh_token ?? stored.token.refresh,
        expiresAt: Date.now() + token.expires_in * 1000,
      },
    })
    return token.access_token
  } catch {
    disconnectSpotify()
    throw new SpotifyAuthError()
  }
}

export class SpotifyAuthError extends Error {
  constructor() {
    super("Your Spotify login expired. Connect again.")
  }
}
/** Spotify refused the request (403) or has no such playlist (404). */
export class SpotifyAccessError extends Error {
  constructor(
    message: string,
    readonly status: 403 | 404
  ) {
    super(message)
  }
}
/** The app's shared request quota is used up: stop calling Spotify. */
export class SpotifyQuotaError extends Error {
  constructor() {
    super(
      "This Spotify app has used up its request quota. Try again later; Cue won’t retry on its own."
    )
  }
}

const FORBIDDEN =
  "Spotify refused access (403). Usually your Spotify account isn’t added under User Management in the app’s dashboard, or the app’s owner doesn’t have Premium. If both are fine, disconnect and connect again."

type ErrorBody = {
  error?: { status?: number; message?: string; reason?: string } | string
  reason?: string
}
const errorBody = (response: Response) =>
  response.json().catch(() => ({})) as Promise<ErrorBody>
const reasonOf = (body: ErrorBody) =>
  (typeof body.error === "object" ? body.error.reason : undefined) ??
  body.reason
const messageOf = (body: ErrorBody) =>
  typeof body.error === "object" ? body.error.message : body.error

let quotaExceeded = false

async function api<T>(
  pathOrUrl: string,
  retries = 0,
  refreshed = false
): Promise<T> {
  if (quotaExceeded) throw new SpotifyQuotaError()
  const url = pathOrUrl.startsWith("http") ? pathOrUrl : `${API}${pathOrUrl}`
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${await accessToken()}` },
  })
  if (response.ok) return (await response.json()) as T
  const body = await errorBody(response)
  if (response.status === 401) {
    // Refresh once; a second 401 means the login is no longer valid.
    if (!refreshed) {
      await accessToken(true)
      return api(pathOrUrl, retries, true)
    }
    disconnectSpotify()
    throw new SpotifyAuthError()
  }
  if (response.status === 429) {
    if (reasonOf(body) === "QUOTA_EXCEEDED") {
      quotaExceeded = true
      throw new SpotifyQuotaError()
    }
    if (retries < 3) {
      const wait = Number(response.headers.get("Retry-After")) || 2
      await new Promise((r) => setTimeout(r, Math.min(30, wait) * 1000))
      return api(pathOrUrl, retries + 1, refreshed)
    }
    throw new Error(
      "Spotify is limiting requests right now. Try again in a minute."
    )
  }
  if (response.status === 403) throw new SpotifyAccessError(FORBIDDEN, 403)
  if (response.status === 404)
    throw new SpotifyAccessError(
      messageOf(body) ?? "Spotify couldn’t find this.",
      404
    )
  throw new Error(
    `Spotify request failed (${response.status}${messageOf(body) ? `: ${messageOf(body)}` : ""}).`
  )
}

type Page<T> = { items: T[]; next: string | null; total: number }
async function all<T>(first: string, max = 10_000) {
  const items: T[] = []
  let next: string | null = first
  while (next && items.length < max) {
    const page: Page<T> = await api<Page<T>>(next)
    items.push(...page.items)
    next = page.next
  }
  return items
}

/** Keeps the profile and playlist list for a few minutes, to save quota. */
const cache = new Map<string, { at: number; value: Promise<unknown> }>()
function cached<T>(key: string, load: () => Promise<T>, ms = 5 * 60_000) {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < ms) return hit.value as Promise<T>
  const value = load()
  value.catch(() => cache.delete(key))
  cache.set(key, { at: Date.now(), value })
  return value
}
export const clearSpotifyCache = () => cache.clear()

export type SpotifyUser = { id: string; name: string }
export const spotifyMe = () =>
  cached("me", async (): Promise<SpotifyUser> => {
    const me = await api<{ id: string; display_name: string | null }>("/me")
    return { id: me.id, name: me.display_name ?? me.id }
  })

export type SpotifyPlaylist = {
  id: string
  name: string
  owner: string
  ownerId: string
  collaborative: boolean
  total: number | null
  /** Changes whenever the playlist's tracks change. */
  snapshotId: string
  url?: string
}
type RawPlaylist = {
  id: string
  name: string
  owner: { id: string; display_name?: string | null }
  collaborative: boolean
  snapshot_id: string
  external_urls?: { spotify?: string }
  items?: { total: number }
  tracks?: { total: number }
}
export const spotifyPlaylists = () =>
  cached("playlists", async (): Promise<SpotifyPlaylist[]> => {
    const raw = await all<RawPlaylist | null>("/me/playlists?limit=50")
    return raw
      .filter((p): p is RawPlaylist => !!p)
      .map((p) => ({
        id: p.id,
        name: p.name,
        owner: p.owner.display_name ?? p.owner.id,
        ownerId: p.owner.id,
        collaborative: p.collaborative,
        total: (p.items ?? p.tracks)?.total ?? null,
        snapshotId: p.snapshot_id,
        url: p.external_urls?.spotify,
      }))
  })

/**
 * One playlist entry: only what matching and the missing list need, since
 * Spotify's terms allow keeping its content only as strictly necessary.
 */
export type SpotifyTrack = {
  title: string
  artists: string[]
  durationMs: number
  isrc?: string
  /** Link to the track on Spotify; absent for your own uploaded files. */
  url?: string
}
type RawTrack = {
  type?: string
  name: string
  artists?: { name: string }[]
  duration_ms: number
  external_ids?: { isrc?: string }
  external_urls?: { spotify?: string }
  is_local?: boolean
}
const toTrack = (raw: RawTrack | null | undefined): SpotifyTrack | null =>
  raw && (raw.type ?? "track") === "track" && raw.name
    ? {
        title: raw.name,
        artists: (raw.artists ?? []).map((a) => a.name).filter(Boolean),
        durationMs: raw.duration_ms,
        isrc: raw.external_ids?.isrc?.toUpperCase() || undefined,
        url: raw.is_local ? undefined : raw.external_urls?.spotify,
      }
    : null

export async function spotifyPlaylistTracks(id: string) {
  // Since February 2026 the endpoint is /items and each entry has `item`;
  // older responses used `track`.
  const entries = await all<{
    item?: RawTrack | null
    track?: RawTrack | null
  }>(
    `/playlists/${encodeURIComponent(id)}/items?limit=100&additional_types=track`
  ).catch((error: unknown) => {
    // Personal apps only get the tracks of your own playlists.
    if (error instanceof SpotifyAccessError)
      throw new SpotifyAccessError(
        `${error.status === 404 ? "Spotify doesn’t share the tracks of its own playlists." : error.message} If this playlist isn’t yours, add its tracks to a playlist you own in Spotify and import that.`,
        error.status
      )
    throw error
  })
  return entries
    .map((e) => toTrack(e.item ?? e.track))
    .filter((t): t is SpotifyTrack => !!t)
}

export async function spotifyLikedTracks() {
  const entries = await all<{ track: RawTrack | null }>("/me/tracks?limit=50")
  return entries
    .map((e) => toTrack(e.track))
    .filter((t): t is SpotifyTrack => !!t)
}

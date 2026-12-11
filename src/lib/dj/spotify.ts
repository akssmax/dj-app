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
export const disconnectSpotify = () => write({ ...read(), token: undefined })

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
    super("Spotify login expired. Connect again.")
  }
}
export class SpotifyAccessError extends Error {}

async function api<T>(pathOrUrl: string, attempt = 0): Promise<T> {
  const url = pathOrUrl.startsWith("http") ? pathOrUrl : `${API}${pathOrUrl}`
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${await accessToken(attempt > 0)}` },
  })
  if (response.status === 401 && attempt === 0) return api(pathOrUrl, 1)
  if (response.status === 429 && attempt < 4) {
    const wait = Number(response.headers.get("Retry-After") ?? 2)
    await new Promise((r) => setTimeout(r, Math.min(30, wait || 2) * 1000))
    return api(pathOrUrl, attempt + 1)
  }
  if (response.status === 403 || response.status === 404)
    throw new SpotifyAccessError(
      "Spotify only lists the tracks of playlists you own. Copy this playlist into your own Spotify library, then import the copy."
    )
  if (!response.ok)
    throw new Error(`Spotify request failed (${response.status}).`)
  return (await response.json()) as T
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

export type SpotifyUser = { id: string; name: string }
export async function spotifyMe(): Promise<SpotifyUser> {
  const me = await api<{ id: string; display_name: string | null }>("/me")
  return { id: me.id, name: me.display_name ?? me.id }
}

export type SpotifyPlaylist = {
  id: string
  name: string
  owner: string
  ownerId: string
  collaborative: boolean
  total: number | null
  image: string | null
  snapshotId: string
}
type RawPlaylist = {
  id: string
  name: string
  owner: { id: string; display_name?: string | null }
  collaborative: boolean
  images: { url: string }[] | null
  snapshot_id: string
  items?: { total: number }
  tracks?: { total: number }
}
export async function spotifyPlaylists(): Promise<SpotifyPlaylist[]> {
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
      image: p.images?.at(-1)?.url ?? null,
      snapshotId: p.snapshot_id,
    }))
}

/** One playlist entry: what the matcher and the missing list need. */
export type SpotifyTrack = {
  title: string
  artists: string[]
  album: string
  durationMs: number
  isrc?: string
  /** Link to the track on Spotify; absent for your own uploaded files. */
  url?: string
}
type RawTrack = {
  type?: string
  name: string
  artists?: { name: string }[]
  album?: { name: string }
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
        album: raw.album?.name ?? "",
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
  )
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

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const json = (
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
) => new Response(JSON.stringify(body), { status, headers })

// The client keeps its quota flag and cache in module state, so each test
// loads a fresh copy.
async function load() {
  vi.resetModules()
  return import("./spotify")
}

beforeEach(() => {
  const data = new Map<string, string>([
    [
      "cue-spotify",
      JSON.stringify({
        clientId: "0123456789abcdef0123456789abcdef",
        token: { access: "a", refresh: "r", expiresAt: Date.now() + 3_600_000 },
      }),
    ],
  ])
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
    removeItem: (k: string) => data.delete(k),
  })
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("Spotify API errors", () => {
  it("stops on QUOTA_EXCEEDED without retrying, and stays stopped", async () => {
    const fetch = vi.fn(async () =>
      json(429, {
        error: { status: 429, message: "quota", reason: "QUOTA_EXCEEDED" },
      })
    )
    vi.stubGlobal("fetch", fetch)
    const spotify = await load()
    await expect(spotify.spotifyMe()).rejects.toBeInstanceOf(
      spotify.SpotifyQuotaError
    )
    await expect(spotify.spotifyLikedTracks()).rejects.toBeInstanceOf(
      spotify.SpotifyQuotaError
    )
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it("waits for Retry-After on other 429s, then succeeds", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(429, {}, { "Retry-After": "3" }))
      .mockResolvedValueOnce(json(200, { id: "me", display_name: "DJ" }))
    vi.stubGlobal("fetch", fetch)
    const spotify = await load()
    const me = spotify.spotifyMe()
    await vi.advanceTimersByTimeAsync(3000)
    await expect(me).resolves.toEqual({ id: "me", name: "DJ" })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it("gives up after a few rate-limit retries", async () => {
    const fetch = vi.fn(async () => json(429, {}, { "Retry-After": "1" }))
    vi.stubGlobal("fetch", fetch)
    const spotify = await load()
    const me = spotify.spotifyMe().catch((e: Error) => e)
    await vi.advanceTimersByTimeAsync(10_000)
    expect((await me) as Error).toBeInstanceOf(Error)
    expect(fetch).toHaveBeenCalledTimes(4)
  })

  it("explains a 403 by its likely causes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json(403, { error: { status: 403, message: "Forbidden" } })
      )
    )
    const spotify = await load()
    await expect(spotify.spotifyMe()).rejects.toThrow(
      /User Management.*Premium/
    )
  })

  it("explains that Spotify-owned playlists have no tracks to import", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json(404, { error: { status: 404, message: "Not found" } })
      )
    )
    const spotify = await load()
    await expect(spotify.spotifyPlaylistTracks("x")).rejects.toThrow(
      /its own playlists/
    )
  })

  it("asks you to connect again when a refreshed token is still refused", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.includes("/api/token")
          ? json(200, { access_token: "b", expires_in: 3600 })
          : json(401, { error: { status: 401, message: "expired" } })
      )
    )
    const spotify = await load()
    await expect(spotify.spotifyMe()).rejects.toBeInstanceOf(
      spotify.SpotifyAuthError
    )
    expect(spotify.spotifyConnected()).toBe(false)
  })

  it("reads playlist entries from `item` and keeps only what matching needs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json(200, {
          next: null,
          total: 2,
          items: [
            {
              item: {
                type: "track",
                name: "Cola",
                artists: [{ name: "CamelPhat" }],
                album: { name: "Dark Matter" },
                duration_ms: 210_000,
                external_ids: { isrc: "gbxyz" },
                external_urls: { spotify: "https://open.spotify.com/track/1" },
                popularity: 80,
              },
            },
            { item: { type: "episode", name: "A podcast", duration_ms: 1 } },
          ],
        })
      )
    )
    const spotify = await load()
    expect(await spotify.spotifyPlaylistTracks("p")).toEqual([
      {
        title: "Cola",
        artists: ["CamelPhat"],
        durationMs: 210_000,
        isrc: "GBXYZ",
        url: "https://open.spotify.com/track/1",
      },
    ])
  })
})

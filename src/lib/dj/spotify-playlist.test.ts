import { describe, expect, it } from "vitest"
import {
  applySpotifyImport,
  rematchSpotifyPlaylist,
  spotifyOnlyEntries,
} from "./spotify-playlist"
import { defaultDatabase } from "./storage"
import type { SpotifyTrack } from "./spotify"
import type { Track } from "./types"

const track = (id: string, title: string, artist: string): Track => ({
  id,
  title,
  artist,
  genre: "House",
  url: "",
  duration: 200,
  bpm: null,
  key: null,
  camelot: null,
  energy: null,
  color: "blue",
  source: "local",
})
const entry = (title: string, artist: string): SpotifyTrack => ({
  title,
  artists: [artist],
  durationMs: 200_000,
})
const playlist = [entry("Cola", "CamelPhat"), entry("Losing It", "FISHER")]

describe("Spotify playlist import", () => {
  const db = {
    ...defaultDatabase,
    tracks: [track("cola", "Cola", "CamelPhat")],
  }

  it("creates a playlist of the matches and remembers the rest", () => {
    const result = applySpotifyImport(
      db,
      { id: "p1", name: "Peak" },
      playlist,
      "t",
      () => "c1"
    )
    expect(result).toMatchObject({
      collectionId: "c1",
      matched: 1,
      total: 2,
      refreshed: false,
    })
    const collection = result.db.collections[0]
    expect(collection).toMatchObject({
      name: "Peak",
      kind: "playlist",
      trackIds: ["cola"],
    })
    expect(collection.spotify!.entries.map((e) => e.trackId)).toEqual([
      "cola",
      null,
    ])
  })

  it("refreshes the same playlist and keeps tracks you added by hand", () => {
    const first = applySpotifyImport(
      db,
      { id: "p1", name: "Peak" },
      playlist,
      "t",
      () => "c1"
    ).db
    const edited = {
      ...first,
      collections: first.collections.map((c) => ({
        ...c,
        name: "Renamed",
        trackIds: [...c.trackIds, "mine"],
      })),
    }
    const again = applySpotifyImport(
      edited,
      { id: "p1", name: "Peak" },
      playlist,
      "t2",
      () => "c2"
    )
    expect(again.refreshed).toBe(true)
    expect(again.db.collections).toHaveLength(1)
    expect(again.db.collections[0]).toMatchObject({
      id: "c1",
      name: "Renamed",
      trackIds: ["cola", "mine"],
    })
  })

  it("finds missing tracks after you add music", () => {
    const first = applySpotifyImport(
      db,
      { id: "p1", name: "Peak" },
      playlist,
      "t",
      () => "c1"
    ).db
    const withMore = {
      ...first,
      tracks: [
        ...first.tracks,
        track("fisher", "Losing It (Extended Mix)", "Fisher"),
      ],
    }
    const result = rematchSpotifyPlaylist(withMore, "c1")
    expect(result.found).toBe(1)
    expect(result.db.collections[0].trackIds).toEqual(["cola", "fisher"])
  })

  it("lists the songs that are only on Spotify, narrowed by search", () => {
    const imported = applySpotifyImport(
      db,
      { id: "p1", name: "Peak" },
      [...playlist, entry("Mañana", "Seedhe Maut")],
      "t",
      () => "c1"
    )
    const collection = imported.db.collections[0]
    const onDevice = new Set(["cola"])
    expect(
      spotifyOnlyEntries(collection, onDevice).map((e) => e.title)
    ).toEqual(["Losing It", "Mañana"])
    expect(
      spotifyOnlyEntries(collection, onDevice, "manana seedhe").map(
        (e) => e.title
      )
    ).toEqual(["Mañana"])
    // A matched file that was later removed counts as Spotify-only again.
    expect(spotifyOnlyEntries(collection, new Set())).toHaveLength(3)
  })
})

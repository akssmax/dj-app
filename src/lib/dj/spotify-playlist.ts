import { matchEntries } from "./spotify-match"
import type { SpotifyTrack } from "./spotify"
import type { LibraryDatabase, SpotifyPlaylistLink } from "./storage"

type Collection = LibraryDatabase["collections"][number]

/** Tracks you added to the playlist by hand, kept across re-imports. */
const manualIds = (collection: Collection | undefined) => {
  if (!collection) return []
  const matched = new Set(
    collection.spotify?.entries.map((e) => e.trackId).filter(Boolean)
  )
  return collection.trackIds.filter((id) => !matched.has(id))
}

const linkedIds = (
  entries: SpotifyPlaylistLink["entries"],
  manual: string[]
) => [
  ...new Set([
    ...entries.flatMap((e) => (e.trackId ? [e.trackId] : [])),
    ...manual,
  ]),
]

/**
 * Creates a playlist from a Spotify playlist, or refreshes the one imported
 * before, with each entry matched to a track on this device.
 */
export function applySpotifyImport(
  db: LibraryDatabase,
  source: { id: string; name: string; snapshotId?: string; url?: string },
  tracks: SpotifyTrack[],
  now = new Date().toISOString(),
  newId: () => string = () => crypto.randomUUID()
) {
  const previous = db.collections.find((c) => c.spotify?.id === source.id)
  const results = matchEntries(tracks, db.tracks)
  const entries = tracks.map((track, i) => ({
    ...track,
    trackId: results[i].trackId,
  }))
  const collection: Collection = {
    id: previous?.id ?? newId(),
    name: previous?.name ?? source.name,
    kind: "playlist",
    trackIds: linkedIds(entries, manualIds(previous)),
    spotify: {
      id: source.id,
      importedAt: now,
      snapshotId: source.snapshotId,
      url: source.url,
      // Keep only what matching and the missing list use.
      entries: entries.map(
        ({ title, artists, durationMs, isrc, url, trackId }) => ({
          title,
          artists,
          durationMs,
          isrc,
          url,
          trackId,
        })
      ),
    },
  }
  return {
    db: {
      ...db,
      collections: previous
        ? db.collections.map((c) => (c.id === previous.id ? collection : c))
        : [...db.collections, collection],
    },
    collectionId: collection.id,
    matched: entries.filter((e) => e.trackId).length,
    total: entries.length,
    refreshed: !!previous,
  }
}

/** Matches still-missing entries again, after you add music to Cue. */
export function rematchSpotifyPlaylist(
  db: LibraryDatabase,
  collectionId: string
) {
  const collection = db.collections.find((c) => c.id === collectionId)
  if (!collection?.spotify) return { db, found: 0 }
  const present = new Set(db.tracks.map((t) => t.id))
  const manual = manualIds(collection)
  const stale = collection.spotify.entries.map((e) =>
    e.trackId && present.has(e.trackId) ? e : { ...e, trackId: null }
  )
  const missing = stale.filter((e) => !e.trackId)
  const results = matchEntries(missing, db.tracks)
  let i = 0
  const entries = stale.map((e) =>
    e.trackId ? e : { ...e, trackId: results[i++].trackId }
  )
  const found =
    entries.filter((e) => e.trackId).length -
    collection.spotify.entries.filter(
      (e) => e.trackId && present.has(e.trackId)
    ).length
  return {
    found,
    db: {
      ...db,
      collections: db.collections.map((c) =>
        c.id === collectionId
          ? {
              ...c,
              trackIds: linkedIds(entries, manual),
              spotify: { ...collection.spotify!, entries },
            }
          : c
      ),
    },
  }
}

const fold = (text: string) =>
  text.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()

/**
 * Songs in an imported Spotify playlist with no audio file on this device,
 * in playlist order, narrowed by a plain-text search.
 */
export function spotifyOnlyEntries(
  collection: Collection,
  onDevice: ReadonlySet<string>,
  search = ""
) {
  const words = fold(search).split(/\s+/).filter(Boolean)
  return (collection.spotify?.entries ?? []).filter((entry) => {
    if (entry.trackId && onDevice.has(entry.trackId)) return false
    const text = fold(`${entry.title} ${entry.artists.join(" ")}`)
    return words.every((word) => text.includes(word))
  })
}

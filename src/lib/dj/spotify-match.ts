import type { Track } from "./types"

/**
 * Matches Spotify playlist entries to tracks on this device.
 *
 * 1. Same ISRC (the recording's ID, read from file tags) wins outright.
 * 2. Otherwise title and artist must agree, with the version respected: a
 *    named remix never matches the original or another remix. Extended and
 *    radio versions of the same mix do match (DJs usually own the extended
 *    one), and so do remasters.
 */

export type MatchEntry = {
  title: string
  artists: string[]
  durationMs: number
  isrc?: string
}
export type MatchCandidate = Pick<
  Track,
  "id" | "title" | "artist" | "duration"
> & {
  isrc?: string
  available?: boolean
}
export type MatchResult = {
  trackId: string | null
  by: "isrc" | "metadata" | null
  score: number
}

const fold = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’`]/g, "")

const words = (value: string) =>
  fold(value)
    .split(/[^a-z0-9]+/)
    .filter(Boolean)

/** Versions that do not make a different mix. */
const GENERIC =
  /^(original( mix| version)?|radio( edit| mix| version)?|(\d{4} )?remaster(ed)?( \d{4})?( version)?|album version|single version|main mix|clean|explicit|dirty|mono|stereo|edit|short edit|extended( mix| version| edit)?|club mix|full length|from .*|bonus track|live)$/

const FEAT = /^(feat|ft|featuring|with)\b\.?\s*/

type Parsed = { base: string[]; version: string | null; featured: string[] }

/** Splits "Song (feat. X) - Y Remix" into base words, version and guests. */
export function parseTitle(title: string): Parsed {
  const featured: string[] = []
  const versions: string[] = []
  let rest = title
  // Bracketed parts: (feat. X), [Extended Mix], (Fisher Remix).
  rest = rest.replace(/[([]([^)\]]*)[)\]]/g, (_, inner: string) => {
    const part = fold(inner).trim()
    if (FEAT.test(part)) featured.push(part.replace(FEAT, ""))
    else versions.push(part)
    return " "
  })
  // Spotify style suffixes: "Song - Extended Mix", "Song - Remastered 2011".
  const dash = rest.split(/\s+[-–—]\s+/)
  rest = dash[0]
  for (const part of dash.slice(1)) {
    const folded = fold(part).trim()
    if (FEAT.test(folded)) featured.push(folded.replace(FEAT, ""))
    else versions.push(folded)
  }
  // Unbracketed "Song feat. X".
  const inline = fold(rest).match(/\s(?:feat|ft|featuring)\.?\s(.+)$/)
  if (inline) {
    featured.push(inline[1])
    rest = fold(rest).slice(0, inline.index)
  }
  const named = versions
    .map((v) =>
      v
        .replace(/[^a-z0-9 ]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter((v) => v && !GENERIC.test(v))
  return {
    base: words(rest),
    version: named.length ? named.join(" ") : null,
    featured,
  }
}

const artistNames = (value: string) =>
  fold(value)
    .split(
      /\s*(?:,|;|\/|&|\band\b|\bx\b|\bvs\.?|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b)\s*/
    )
    .map((a) => a.replace(/[^a-z0-9]+/g, " ").trim())
    .filter((a) => a && a !== "unknown artist")

const overlap = (a: string[], b: string[]) => {
  if (!a.length || !b.length) return 0
  const set = new Set(b)
  const shared = a.filter((w) => set.has(w)).length
  return (2 * shared) / (a.length + b.length)
}

/** 0–1: how likely this local track is the Spotify entry. */
export function matchScore(entry: MatchEntry, track: MatchCandidate) {
  if (
    entry.isrc &&
    track.isrc &&
    entry.isrc.toUpperCase() === track.isrc.toUpperCase()
  )
    return 1
  const want = parseTitle(entry.title)
  const have = parseTitle(track.title)
  // Different mixes are different records.
  if (want.version !== have.version) {
    if (!want.version || !have.version) return 0
    if (overlap(words(want.version), words(have.version)) < 0.8) return 0
  }
  const title = overlap(want.base, have.base)
  if (title < 0.75) return 0

  const wantArtists = [
    ...entry.artists.flatMap(artistNames),
    ...want.featured.flatMap(artistNames),
  ]
  const haveArtists = [
    ...artistNames(track.artist),
    ...have.featured.flatMap(artistNames),
  ]
  const durationGap = Math.abs(entry.durationMs / 1000 - track.duration)
  if (!haveArtists.length) {
    // "Unknown artist" files: only an exact title at the same length.
    return title === 1 && track.duration > 0 && durationGap <= 2 ? 0.8 : 0
  }
  const sameArtist = wantArtists.some((a) => haveArtists.includes(a))
    ? 1
    : overlap(wantArtists.flatMap(words), haveArtists.flatMap(words))
  if (sameArtist < 0.5) return 0
  // Extended vs radio lengths differ a lot, so length only breaks ties.
  const duration =
    !track.duration || !entry.durationMs
      ? 0.5
      : durationGap <= 3
        ? 1
        : durationGap <= 15
          ? 0.7
          : 0.4
  return 0.55 * title + 0.3 * sameArtist + 0.15 * duration
}

export const MATCH_THRESHOLD = 0.78

export function matchEntry(
  entry: MatchEntry,
  tracks: MatchCandidate[]
): MatchResult {
  let best: MatchResult = { trackId: null, by: null, score: 0 }
  for (const track of tracks) {
    // Prefer files that are reachable now over ones on an unplugged drive.
    const score =
      matchScore(entry, track) - (track.available === false ? 0.01 : 0)
    if (score > best.score)
      best = {
        trackId: track.id,
        by: score >= 0.99 && entry.isrc && track.isrc ? "isrc" : "metadata",
        score,
      }
    if (best.by === "isrc") break
  }
  return best.score >= MATCH_THRESHOLD
    ? best
    : { trackId: null, by: null, score: best.score }
}

export function matchEntries(entries: MatchEntry[], tracks: MatchCandidate[]) {
  const byIsrc = new Map<string, MatchCandidate>()
  for (const track of tracks)
    if (track.isrc && track.available !== false)
      byIsrc.set(track.isrc.toUpperCase(), track)
  return entries.map((entry): MatchResult => {
    const exact = entry.isrc && byIsrc.get(entry.isrc.toUpperCase())
    return exact
      ? { trackId: exact.id, by: "isrc", score: 1 }
      : matchEntry(entry, tracks)
  })
}

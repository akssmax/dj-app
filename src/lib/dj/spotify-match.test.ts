import { describe, expect, it } from "vitest"
import { matchEntries, matchEntry, parseTitle } from "./spotify-match"
import type { MatchCandidate, MatchEntry } from "./spotify-match"

const local = (
  id: string,
  title: string,
  artist: string,
  duration = 200,
  extra: Partial<MatchCandidate> = {}
): MatchCandidate => ({ id, title, artist, duration, ...extra })
const spotify = (
  title: string,
  artists: string[],
  seconds = 200,
  isrc?: string
): MatchEntry => ({ title, artists, durationMs: seconds * 1000, isrc })

describe("parseTitle", () => {
  it("separates guests and versions", () => {
    expect(parseTitle("Titanium (feat. Sia)")).toEqual({
      base: ["titanium"],
      version: null,
      featured: ["sia"],
    })
    expect(parseTitle("Losing It - Extended Mix").version).toBeNull()
    expect(parseTitle("Losing It (Original Mix)").version).toBeNull()
    expect(parseTitle("Hey Jude - Remastered 2015").version).toBeNull()
    expect(parseTitle("Cola - Fisher Remix").version).toBe("fisher remix")
    expect(parseTitle("Cola (Fisher Remix)").version).toBe("fisher remix")
  })
})

describe("matchEntry", () => {
  const library = [
    local("a", "Losing It (Extended Mix)", "FISHER", 380),
    local("b", "Cola", "CamelPhat, Elderbrook", 210),
    local("c", "Cola (Fisher Remix)", "CamelPhat & Elderbrook", 330),
    local("d", "Titanium", "David Guetta feat. Sia", 245),
    local("e", "Beyoncé Song", "Unknown artist", 180),
    local("f", "Strobe", "deadmau5", 637, { isrc: "USUS11000001" }),
  ]

  it("matches by ISRC first", () => {
    const [result] = matchEntries(
      [spotify("Strobe - Radio Edit", ["deadmau5"], 200, "USUS11000001")],
      library
    )
    expect(result).toMatchObject({ trackId: "f", by: "isrc" })
  })

  it("matches radio and extended versions of the same mix", () => {
    expect(
      matchEntry(spotify("Losing It", ["FISHER"], 247), library).trackId
    ).toBe("a")
  })

  it("keeps remixes apart from the original", () => {
    expect(
      matchEntry(spotify("Cola", ["CamelPhat", "Elderbrook"], 210), library)
        .trackId
    ).toBe("b")
    expect(
      matchEntry(
        spotify(
          "Cola - Fisher Remix",
          ["CamelPhat", "Elderbrook", "FISHER"],
          330
        ),
        library
      ).trackId
    ).toBe("c")
    expect(
      matchEntry(
        spotify("Cola - Purple Disco Machine Remix", ["CamelPhat"], 300),
        library
      ).trackId
    ).toBeNull()
  })

  it("reads guests from the title or the artist tag", () => {
    expect(
      matchEntry(
        spotify("Titanium (feat. Sia)", ["David Guetta", "Sia"], 245),
        library
      ).trackId
    ).toBe("d")
  })

  it("ignores accents and case", () => {
    expect(
      matchEntry(spotify("BEYONCE SONG", ["Someone"], 180), library).trackId
    ).toBe("e")
  })

  it("needs the artist to agree", () => {
    expect(
      matchEntry(spotify("Cola", ["Someone Else"], 210), library).trackId
    ).toBeNull()
  })

  it("only matches unknown-artist files on exact title and length", () => {
    expect(
      matchEntry(spotify("Beyonce Song", ["X"], 240), library).trackId
    ).toBeNull()
  })

  it("prefers a reachable file", () => {
    const tracks = [
      local("gone", "Cola", "CamelPhat", 210, { available: false }),
      local("here", "Cola", "CamelPhat", 210),
    ]
    expect(
      matchEntry(spotify("Cola", ["CamelPhat"], 210), tracks).trackId
    ).toBe("here")
  })
})

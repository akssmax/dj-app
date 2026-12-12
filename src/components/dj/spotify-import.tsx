import { useEffect, useState } from "react"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  SpotifyAuthError,
  disconnectSpotify,
  finishSpotifyLogin,
  setSpotifyClientId,
  spotifyAddressAllowed,
  spotifyClientId,
  spotifyClientIdFromEnv,
  spotifyConnected,
  spotifyLikedTracks,
  spotifyMe,
  spotifyPlaylistTracks,
  spotifyPlaylists,
  spotifyRedirectUri,
  startSpotifyLogin,
} from "@/lib/dj/spotify"
import type { SpotifyPlaylist, SpotifyUser } from "@/lib/dj/spotify"
import type { LibraryDatabase } from "@/lib/dj/storage"
import { Icon } from "./icons"
import { useDJ } from "./provider"

type Source = { id: string; name: string; snapshotId?: string; url?: string }
const LIKED: Source = {
  id: "liked",
  name: "Liked Songs",
  url: "https://open.spotify.com/collection/tracks",
}

/** Sidebar button, the import dialog, and the return from Spotify's login. */
export function SpotifyImport() {
  const { notify } = useDJ()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    void finishSpotifyLogin().then((result) => {
      if (result === "none") return
      if (result === "connected") setOpen(true)
      else notify(result.error)
    })
  }, [notify])
  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>
        <Icon name="spotify" size={15} />
        <span>Import from Spotify</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="spotify-dialog">
          <DialogTitle>Import from Spotify</DialogTitle>
          <DialogDescription>
            Brings your Spotify playlists into Cue and matches each track to the
            music on this device. Cue can’t play Spotify audio, so tracks you
            don’t have here are listed for you to find.
          </DialogDescription>
          {open && <SpotifyImportBody onDone={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  )
}

function SpotifyImportBody({ onDone }: { onDone: () => void }) {
  const [clientId, setClientId] = useState(spotifyClientId())
  // The saved ID lives in localStorage; mirror it in state so saving or
  // clearing it re-renders the dialog.
  const [savedId, setSavedId] = useState(spotifyClientId())
  const [connected, setConnected] = useState(spotifyConnected())
  if (!spotifyAddressAllowed()) {
    const url = `http://127.0.0.1:${location.port || 80}${location.pathname}`
    return (
      <div className="spotify-step">
        <p>
          Spotify doesn’t accept logins from <code>localhost</code>. Open Cue at
          the loopback address instead:
        </p>
        <a className={buttonVariants()} href={url}>
          Open {url}
        </a>
      </div>
    )
  }
  if (!savedId)
    return (
      <SpotifySetup
        clientId={clientId}
        onChange={setClientId}
        onSave={() => {
          setSpotifyClientId(clientId)
          setSavedId(spotifyClientId())
        }}
      />
    )
  if (!connected)
    return (
      <div className="spotify-step">
        <Button onClick={() => void startSpotifyLogin()}>
          <Icon name="spotify" size={16} /> Connect Spotify
        </Button>
        <p className="muted">
          Cue asks to read your playlists and Liked Songs. Your login stays in
          this browser.
          {!spotifyClientIdFromEnv() && (
            <>
              {" "}
              <button
                className="spotify-text-button"
                onClick={() => {
                  setSpotifyClientId("")
                  setSavedId("")
                }}
              >
                Change Client ID
              </button>
            </>
          )}
        </p>
      </div>
    )
  return (
    <SpotifyPlaylists
      onDone={onDone}
      onLoggedOut={() => {
        disconnectSpotify()
        setConnected(false)
      }}
    />
  )
}

function SpotifySetup({
  clientId,
  onChange,
  onSave,
}: {
  clientId: string
  onChange: (value: string) => void
  onSave: () => void
}) {
  const redirect = spotifyRedirectUri()
  return (
    <div className="spotify-step">
      <ol className="spotify-steps">
        <li>
          Open the{" "}
          <a
            href="https://developer.spotify.com/dashboard"
            target="_blank"
            rel="noreferrer"
          >
            Spotify developer dashboard
          </a>{" "}
          and create an app with <strong>Web API</strong> selected.
        </li>
        <li>
          Add this Redirect URI: <code>{redirect}</code>{" "}
          <button
            className="spotify-text-button"
            onClick={() => void navigator.clipboard.writeText(redirect)}
          >
            Copy
          </button>
        </li>
        <li>
          Paste the app’s Client ID below. Spotify lets the app’s owner and up
          to 5 people added under User Management log in.
        </li>
      </ol>
      <form
        className="spotify-client-form"
        onSubmit={(event) => {
          event.preventDefault()
          onSave()
        }}
      >
        <Input
          aria-label="Spotify Client ID"
          placeholder="Client ID"
          value={clientId}
          spellCheck={false}
          onChange={(event) => onChange(event.target.value)}
        />
        <Button
          type="submit"
          disabled={!/^[0-9a-f]{32}$/i.test(clientId.trim())}
        >
          Save
        </Button>
      </form>
    </div>
  )
}

type Loaded = { me: SpotifyUser; playlists: SpotifyPlaylist[] }

function SpotifyPlaylists({
  onDone,
  onLoggedOut,
}: {
  onDone: () => void
  onLoggedOut: () => void
}) {
  const { database, importSpotifyPlaylist, notify } = useDJ()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const fail = (e: unknown) => {
    if (e instanceof SpotifyAuthError) return onLoggedOut()
    setError((e as Error).message)
  }
  useEffect(() => {
    let live = true
    Promise.all([spotifyMe(), spotifyPlaylists()])
      .then(([me, playlists]) => live && setLoaded({ me, playlists }))
      .catch((e) => live && fail(e))
    return () => {
      live = false
    }
  }, [])
  const imported = (id: string) =>
    database.collections.some((c) => c.spotify?.id === id)
  const run = async (source: Source) => {
    setBusy(source.id)
    setError(null)
    try {
      // An unchanged playlist (same snapshot) needs no new API calls: match
      // the saved entries again instead, to stay within Spotify's quota.
      const previous = database.collections.find(
        (c) => c.spotify?.id === source.id
      )?.spotify
      const tracks =
        source.snapshotId && previous?.snapshotId === source.snapshotId
          ? previous.entries.map(({ trackId: _, ...entry }) => entry)
          : source.id === LIKED.id
            ? await spotifyLikedTracks()
            : await spotifyPlaylistTracks(source.id)
      const result = importSpotifyPlaylist(source, tracks)
      if (!result) throw new Error("Your library is still loading. Try again.")
      notify(
        `${source.name}: ${result.matched.toLocaleString()} of ${result.total.toLocaleString()} tracks found on this device.`
      )
      onDone()
    } catch (e) {
      fail(e)
    } finally {
      setBusy(null)
    }
  }
  if (!loaded && !error)
    return (
      <p className="muted" role="status">
        Loading your playlists…
      </p>
    )
  const rows: {
    source: Source
    detail: string
    readable: boolean
  }[] = [
    { source: LIKED, detail: "Your saved tracks", readable: true },
    ...(loaded?.playlists ?? []).map((p) => {
      const readable = p.ownerId === loaded!.me.id || p.collaborative
      return {
        source: {
          id: p.id,
          name: p.name,
          snapshotId: p.snapshotId,
          url: p.url,
        },
        detail: [
          p.total !== null
            ? `${p.total} track${p.total === 1 ? "" : "s"}`
            : null,
          readable
            ? null
            : `by ${p.owner} · only your own playlists can be imported`,
        ]
          .filter(Boolean)
          .join(" · "),
        readable,
      }
    }),
  ]
  return (
    <div className="spotify-step">
      {error && (
        <p className="spotify-error" role="alert">
          {error}
        </p>
      )}
      <ul className="spotify-playlists">
        {rows.map(({ source, detail, readable }) => (
          <li key={source.id}>
            <div>
              <strong>{source.name}</strong>
              <small>{detail}</small>
            </div>
            <Button
              size="sm"
              variant={imported(source.id) ? "outline" : "default"}
              disabled={busy !== null || !readable}
              title={
                readable
                  ? undefined
                  : "Spotify only lists the tracks of playlists you own. Save a copy to your library in Spotify, then import the copy."
              }
              onClick={() => void run(source)}
            >
              {busy === source.id
                ? "Importing…"
                : imported(source.id)
                  ? "Refresh"
                  : "Import"}
            </Button>
          </li>
        ))}
      </ul>
      {loaded && (
        <p className="muted">
          Logged in as {loaded.me.name} ·{" "}
          <button className="spotify-text-button" onClick={onLoggedOut}>
            Disconnect
          </button>
        </p>
      )}
    </div>
  )
}

const searchLinks = (query: string) => [
  [
    "Beatport",
    `https://www.beatport.com/search?q=${encodeURIComponent(query)}`,
  ],
  ["Bandcamp", `https://bandcamp.com/search?q=${encodeURIComponent(query)}`],
]

/** Above an imported playlist: the Spotify tracks not on this device. */
export function SpotifyMissing({
  collection,
}: {
  collection: LibraryDatabase["collections"][number]
}) {
  const { rematchSpotifyPlaylist, notify } = useDJ()
  const [open, setOpen] = useState(false)
  if (!collection.spotify) return null
  const missing = collection.spotify.entries.filter((e) => !e.trackId)
  const total = collection.spotify.entries.length
  return (
    <div className="spotify-missing">
      <div className="spotify-missing-head">
        <span className="spotify-missing-summary">
          <Icon name="spotify" size={15} />
          <span>
            {missing.length
              ? `${(total - missing.length).toLocaleString()} of ${total.toLocaleString()} Spotify tracks on this device`
              : `All ${total.toLocaleString()} Spotify tracks on this device`}
          </span>
        </span>
        {/* One group, so the actions wrap together instead of one by one. */}
        <span className="spotify-missing-actions">
          {collection.spotify.url && (
            <a
              className="spotify-open"
              href={collection.spotify.url}
              target="_blank"
              rel="noreferrer"
            >
              Open in Spotify
            </a>
          )}
          {missing.length > 0 && (
            <>
              <Button
                size="xs"
                variant="ghost"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
              >
                {open
                  ? "Hide missing"
                  : `Show ${missing.length.toLocaleString()} missing`}
              </Button>
              <Button
                size="xs"
                variant="ghost"
                title="Look for the missing tracks again after adding music"
                onClick={() => {
                  const found = rematchSpotifyPlaylist(collection.id)
                  notify(
                    found
                      ? `Found ${found} more track${found === 1 ? "" : "s"}.`
                      : "No new matches. Add the files to Cue, then look again."
                  )
                }}
              >
                Look again
              </Button>
            </>
          )}
        </span>
      </div>
      {open && (
        <ul className="spotify-missing-list">
          {missing.map((entry, i) => {
            const query = `${entry.artists[0] ?? ""} ${entry.title}`.trim()
            return (
              <li key={`${entry.url ?? entry.title}-${i}`}>
                <span>
                  {entry.title}
                  <small>{entry.artists.join(", ")}</small>
                </span>
                <span className="spotify-missing-links">
                  {entry.url && (
                    <a href={entry.url} target="_blank" rel="noreferrer">
                      Spotify
                    </a>
                  )}
                  {searchLinks(query).map(([label, href]) => (
                    <a key={label} href={href} target="_blank" rel="noreferrer">
                      {label}
                    </a>
                  ))}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

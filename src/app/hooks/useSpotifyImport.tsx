import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import axios from "axios"
import { useQueue } from "./useQueue"
import { ITrack } from "@/app/interfaces/track.interface"
import { ImportResult, ImportSong } from "@/app/interfaces/import.interface"

// Small, so the progress keeps moving.
const MATCH_BATCH = 5

export type ImportRow = { id: number; song: ImportSong; result?: ImportResult }

const trackKey = (t: ITrack) => `${t.source ?? 'tidal'}:${t.id}`
const foundTrack = (row: ImportRow) => (row.result?.status === 'found' ? row.result.track : undefined)

const matchSongs = (rows: ImportRow[]) =>
  axios.post<ImportResult[]>('/api/import/match', rows.map(r => r.song)).then(r => r.data)

export const useSpotifyImport = () => {
  const [rows, setRows] = useState<ImportRow[]>([])
  const [matching, setMatching] = useState(false)
  // Downloads that left the queue without ending up in the library.
  const [failedKeys, setFailedKeys] = useState<Set<string>>(new Set())
  const queue = useQueue()
  const queuedKeys = useMemo(() => new Set(queue.map(trackKey)), [queue])

  // A new import or leaving the page stops the previous run.
  const run = useRef(0)
  useEffect(() => () => { run.current++ }, [])

  const applyResults = useCallback((batch: ImportRow[], results: ImportResult[]) => {
    const byId = new Map(batch.map((r, i) => [r.id, results[i]]))
    setRows(prev => prev.map(r => (byId.has(r.id) ? { ...r, result: byId.get(r.id) } : r)))
  }, [])

  const match = useCallback(async (todo: ImportRow[]) => {
    const current = ++run.current
    setMatching(true)
    for (let i = 0; i < todo.length; i += MATCH_BATCH) {
      const batch = todo.slice(i, i + MATCH_BATCH)
      const results = await matchSongs(batch).catch(() => batch.map((): ImportResult => ({ status: 'failed' })))
      if (run.current !== current) return
      applyResults(batch, results)
    }
    setMatching(false)
  }, [applyResults])

  const start = (songs: ImportSong[]) => {
    const fresh = songs.map((song, id) => ({ id, song }))
    setRows(fresh)
    setFailedKeys(new Set())
    match(fresh)
  }

  const reset = () => {
    run.current++
    setRows([])
    setMatching(false)
  }

  const retry = () => {
    const failed = rows.filter(r => r.result?.status === 'failed').map(r => ({ ...r, result: undefined }))
    const ids = new Set(failed.map(r => r.id))
    setRows(prev => prev.map(r => (ids.has(r.id) ? { ...r, result: undefined } : r)))
    match(failed)
  }

  // Found, not in the library or queue yet, and each track once.
  const downloadable = useMemo(() => {
    const tracks = new Map<string, ITrack>()
    for (const row of rows) {
      const track = foundTrack(row)
      if (track && !track.isDownloaded && !queuedKeys.has(trackKey(track))) tracks.set(trackKey(track), track)
    }
    return [...tracks.values()]
  }, [rows, queuedKeys])

  const download = async () => {
    await axios.post('/api/tracks', downloadable)
    setFailedKeys(new Set())
  }

  // When songs of ours leave the queue, ask the server whether they made it into the library.
  const previousQueued = useRef<Set<string>>(new Set())
  useEffect(() => {
    const finished = rows.filter(r => {
      const track = foundTrack(r)
      return track && previousQueued.current.has(trackKey(track)) && !queuedKeys.has(trackKey(track))
    })
    previousQueued.current = queuedKeys

    for (let i = 0; i < finished.length; i += MATCH_BATCH) {
      const batch = finished.slice(i, i + MATCH_BATCH)
      matchSongs(batch).then(results => {
        applyResults(batch, results)
        const failed = results.flatMap(r => (r.status === 'found' && !r.track.isDownloaded ? [trackKey(r.track)] : []))
        if (failed.length > 0) setFailedKeys(prev => new Set([...prev, ...failed]))
      }).catch(err => console.error('Library check failed:', err))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queuedKeys])

  const downloadState = (track: ITrack): 'downloaded' | 'queued' | 'failed' | null => {
    if (track.isDownloaded) return 'downloaded'
    if (queuedKeys.has(trackKey(track))) return 'queued'
    return failedKeys.has(trackKey(track)) ? 'failed' : null
  }

  return { rows, matching, downloadable, start, reset, retry, download, downloadState }
}

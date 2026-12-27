import { ImportSong } from "@/app/interfaces/import.interface"

// Exportify translates its column names, but always writes the columns in this order.
const COLUMN = { uri: 0, title: 1, artists: 3, album: 5, albumArtists: 7, duration: 12, isrc: 16 }

// Quoted cells can hold commas, line breaks and doubled quotes.
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false

  const endCell = () => { row.push(cell); cell = '' }
  const endRow = () => { endCell(); rows.push(row); row = [] }

  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c !== '"') cell += c
      else if (text[i + 1] === '"') { cell += '"'; i++ }
      else quoted = false
    }
    else if (c === '"') quoted = true
    else if (c === ',') endCell()
    else if (c === '\n') endRow()
    else if (c !== '\r') cell += c
  }
  if (cell || row.length > 0) endRow()
  return rows
}

// Names are separated by commas; a comma inside a name is written as "\,".
const splitNames = (cell: string) =>
  (cell.match(/(?:\\,|[^,])+/g) ?? []).map(n => n.replace(/\\,/g, ',').trim()).filter(Boolean)

// Throws a message for the user when the file isn't an Exportify playlist.
export function parseExportify(text: string): ImportSong[] {
  const rows = parseCsv(text.replace(/^\uFEFF/, ''))
  if (rows.some(r => r[COLUMN.uri]?.startsWith('spotify:album:'))) {
    throw new Error("This is Exportify's list of saved albums. Export a playlist or your Liked Songs instead.")
  }

  const songs = new Map<string, ImportSong>()
  for (const r of rows) {
    const uri = r[COLUMN.uri] ?? ''
    if (!/^spotify:(track|local):/.test(uri) || !r[COLUMN.title]) continue // header, podcast episodes
    const artists = splitNames(r[COLUMN.artists] ?? '')
    if (artists.length === 0) continue
    songs.set(uri, {
      title: r[COLUMN.title],
      artists,
      album: r[COLUMN.album] ?? '',
      albumArtist: splitNames(r[COLUMN.albumArtists] ?? '')[0] ?? '',
      durationMs: Number(r[COLUMN.duration]) || 0,
      isrc: r[COLUMN.isrc] ?? '',
    })
  }
  if (songs.size === 0) throw new Error("No songs found. Use a CSV file made with Exportify.")
  return [...songs.values()]
}

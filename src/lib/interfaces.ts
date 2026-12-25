import { ITrack } from "@/app/interfaces/track.interface"
import { MusicSource } from "@/app/interfaces/source.interface"

export interface DisplayItem {
  Type: "Album" | "Single"
  Title: string
  Artist: string
  ArtistId?: number
  Source?: MusicSource
  Tracks: ITrack[]
  ReleaseDate?: string
}

// Start MusicBrainz interfaces
export interface MbReleaseGroup {
  id: string;
  title: string;
  tags?: MbTag[];
}

export interface MbTag {
  name: string;
  count?: number;
}
// End MusicBrainz interfaces
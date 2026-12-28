import { MusicSource } from "./source.interface";

export interface IFollowedArtist {
  id: string;
  source: MusicSource;
  name: string;
  picture: string;
  autoDownload: boolean;
}

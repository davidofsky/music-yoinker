import axios from "axios";
import Config from "./config";
import MusicBrainz from './musicbrainz';

type TidalAlbum = {
  id: string,
  releaseDate: string
  albumArtist: string
  genres: string[]
}

export default class Tidal {
  private static API_BASE = 'https://openapi.tidal.com/v2/';
  private static COUNTRY = 'US';

  private static readonly MAX_MEMORIZED_ALBUMS = 5;
  private static tidalAlbums: TidalAlbum[] = [];

  private static authToken = "";
  private static tokenExpiry: number = 0;

  private static async getAuthToken() {
    logger.info("Retrieving authentication token from Tidal");

    const credentials = btoa(`${Config.TIDAL_CLIENT_ID}:${Config.TIDAL_CLIENT_SECRET}`);

    const result = await axios.post('https://auth.tidal.com/v1/oauth2/token',
      new URLSearchParams({ grant_type: "client_credentials" }).toString(),
      {
        headers: {
          'Authorization': `Basic ${credentials}`,
          'Content-Type': 'application/x-www-form-urlencoded'
        }
      }
    );

    this.authToken = result.data.access_token;

    try {
      const payload = this.authToken.split('.')[1];
      const decoded = JSON.parse(atob(payload));
      this.tokenExpiry = (decoded.exp * 1000); // <-- x 1000 to convert to MS
    } catch (e) {
      logger.error({ err: e }, "Failed to get expiration date of tidal JWT token")
      this.tokenExpiry = Date.now();
    }

    logger.info("Retrieved auth token from Tidal.")
  }

  /**
   * The 10 seconds buffer is to avoid using a token that is about to expire while making a request.
   * @returns true if the token is expired or will expire in the next 10 seconds, false otherwise
   */
  private static isTokenExpired(): boolean {
    const tenSecondsInMs = 10000;
    return !this.authToken || Date.now() + tenSecondsInMs >= this.tokenExpiry;
  }

  public static async getAlbum(albumId: string, firstAttempt = true) : Promise<TidalAlbum> {
    const memory = this.tidalAlbums.find(a => a.id === albumId);
    if (memory) return memory;

    if (this.isTokenExpired()) {
      await this.getAuthToken();
    }

    try {
      const result = await axios.get(`${this.API_BASE}albums/${albumId}`, {
        headers: {
          "accept": "application/vnd.api+json",
          "authorization": `Bearer ${this.authToken}`
        },
        params: {
          countryCode: this.COUNTRY,
          include: "artists"
        }
      });

      const albumTitle = result.data.data.attributes.title;
      const albumArtist = result.data.included.find((i:any) => i.type ="artists").attributes.name;
      const releaseDate = result.data.data.attributes.releaseDate; //example: 2025-06-13
      const genres = await MusicBrainz.getGenres(albumTitle, albumArtist, releaseDate.split('-')[0]);
      logger.debug(`Found genres: ${genres}`)

      const tidalAlbum: TidalAlbum = {
        id: albumId,
        albumArtist,
        releaseDate: releaseDate,
        genres
      }

      this.tidalAlbums.push(tidalAlbum);
      if (this.tidalAlbums.length > this.MAX_MEMORIZED_ALBUMS) {
        this.tidalAlbums.shift();
      }

      return tidalAlbum;
    } catch (e) {
      if (axios.isAxiosError(e) && e.response?.status === 401 && firstAttempt) {
        logger.warn(`401 Unauthorized for album ${albumId}.`);
        await this.getAuthToken();
        return this.getAlbum(albumId, false);
      }

      logger.error({ err: e }, `Error fetching album from Tidal with ID ${albumId}`);
      throw e;
    }
  }
}
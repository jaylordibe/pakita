import { BackgroundResponseDto } from '../../backgrounds/dto/background-response.dto';
import { MediaResponseDto } from '../../media/dto/media-response.dto';
import { PlaylistResponseDto } from '../../playlists/dto/playlist-response.dto';
import { SongResponseDto } from '../../songs/dto/song-response.dto';
import { DefaultStyleResponseDto } from '../../styles/dto/default-style-response.dto';
import { StyleResponseDto } from '../../styles/dto/style-response.dto';

export class SyncedSongDto {
  id!: string;
  syncVersion!: number;
  /** A deletion: remove the song locally. `song` is then null. */
  isDeleted!: boolean;
  song!: SongResponseDto | null;
}

export class SyncedStyleDto {
  id!: string;
  syncVersion!: number;
  /** A deletion: remove the style locally. `style` is then null. */
  isDeleted!: boolean;
  style!: StyleResponseDto | null;
}

/**
 * A default style, changed: replace the laptop's style of its `kind`. Never
 * deleted; a kind the feed never sent is the built-in look.
 */
export class SyncedDefaultStyleDto {
  syncVersion!: number;
  defaultStyle!: DefaultStyleResponseDto;
}

export class SyncedBackgroundDto {
  id!: string;
  syncVersion!: number;
  /** A deletion: remove the background locally. `background` is then null. */
  isDeleted!: boolean;
  background!: BackgroundResponseDto | null;
}

export class SyncedMediaDto {
  id!: string;
  syncVersion!: number;
  /**
   * A deletion: remove the video, and its downloaded file, locally. `media`
   * is then null.
   */
  isDeleted!: boolean;
  media!: MediaResponseDto | null;
}

export class SyncedPlaylistDto {
  id!: string;
  syncVersion!: number;
  /** A deletion: remove the playlist locally. `playlist` is then null. */
  isDeleted!: boolean;
  playlist!: PlaylistResponseDto | null;
}

/**
 * One page of a workspace's changes, oldest first. A page holds at most
 * `limit` changes in all, across songs, styles, backgrounds, media
 * and playlists; every change
 * has its own version, so `nextCursor` never splits one.
 *
 * The desktop keeps `epoch` and `nextCursor`. When `epoch` differs from the
 * one it kept, or its cursor is above `latestVersion`, the server's history
 * was replaced (a backup was restored): it must discard its copy and
 * resynchronise from cursor 0.
 */
export class SyncChangesResponseDto {
  epoch!: string;
  latestVersion!: number;
  /** Pass as `cursor` to fetch the next page. */
  nextCursor!: number;
  hasMore!: boolean;
  songs!: SyncedSongDto[];
  /**
   * The workspace's styles. While a change of default is split between two
   * pages, two styles may be flagged: the one with the higher `syncVersion`
   * is the default.
   */
  styles!: SyncedStyleDto[];
  /**
   * The changed styles that are a default, as desktops older than API level
   * 19 read them. The same changes as in `styles`, not more.
   */
  defaultStyles!: SyncedDefaultStyleDto[];
  /** Saved backgrounds, which the operator chooses from while live. */
  backgrounds!: SyncedBackgroundDto[];
  /**
   * Background images and videos. A background names one by `mediaId`; the
   * bytes are downloaded separately (`GET …/media/:id/download`).
   */
  media!: SyncedMediaDto[];
  playlists!: SyncedPlaylistDto[];
}

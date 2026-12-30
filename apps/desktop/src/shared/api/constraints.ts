// Generated from apps/api/openapi.json by scripts/generate-api-enums.mjs.
// Do not edit: run `pnpm generate:api`.
import type { components } from './openapi';

interface FieldConstraints {
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly pattern?: string;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly minItems?: number;
  readonly maxItems?: number;
  /** Each entry of a list matches it. */
  readonly itemPattern?: string;
}

/** Each request and response field's limits, as the API publishes them. */
export const apiConstraints = {
  AcceptWorkspaceInvitationDto: { token: { minLength: 20, maxLength: 200 } },
  AddWorkspaceMembershipDto: { notes: { maxLength: 1000 } },
  BibleVerseInputDto: {
    number: { minimum: 1, maximum: 200 },
    text: { minLength: 1, maxLength: 8000 },
  },
  CloseAccountDto: { currentPassword: { minLength: 8, maxLength: 72 } },
  CreateAppVersionDto: {
    version: { minLength: 1, maxLength: 50 },
    description: { maxLength: 2000 },
    downloadUrl: { maxLength: 2048 },
  },
  CreateBackgroundDto: { name: { minLength: 1, maxLength: 60 } },
  CreateBibleTranslationDto: {
    code: { pattern: '^[A-Z0-9]{2,12}$' },
    name: { minLength: 1, maxLength: 120 },
    languageCode: {
      maxLength: 40,
      pattern: '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$',
    },
    licence: { minLength: 1, maxLength: 2000 },
    attribution: { minLength: 1, maxLength: 200 },
    sourceUrl: { maxLength: 500 },
  },
  CreateDeviceTokenDto: {
    token: { minLength: 1, maxLength: 512 },
    deviceOsVersion: { minLength: 1, maxLength: 50 },
  },
  CreateMediaDto: {
    name: { minLength: 1, maxLength: 80 },
    width: { minimum: 1, maximum: 1920 },
    height: { minimum: 1, maximum: 1920 },
    durationMs: { minimum: 1, maximum: 3600000 },
  },
  CreateMediaUploadDto: {
    fileName: { minLength: 1, maxLength: 255 },
    sizeBytes: { minimum: 1, maximum: 1073741824 },
    sha256: { pattern: '^[0-9a-f]{64}$' },
  },
  CreatePlaylistDto: {
    items: { maxItems: 100 },
    name: { minLength: 1, maxLength: 120 },
    serviceDate: { maxLength: 10 },
  },
  CreateSongDto: {
    sections: { minItems: 1, maxItems: 100 },
    arrangements: { minItems: 1, maxItems: 20 },
    title: { minLength: 1, maxLength: 200 },
    artist: { maxLength: 200 },
  },
  CreateStyleDto: {
    name: { minLength: 1, maxLength: 60 },
    textScale: { minimum: 50, maximum: 200 },
  },
  CreateUserDto: {
    username: { minLength: 3, maxLength: 30, pattern: '^[a-zA-Z0-9._-]+$' },
    password: {
      minLength: 8,
      maxLength: 72,
      pattern: '^(?=.*[A-Za-z])(?=.*\\d).+$',
    },
    firstName: { minLength: 1, maxLength: 100 },
    middleName: { maxLength: 100 },
    lastName: { minLength: 1, maxLength: 100 },
    timezone: { maxLength: 64 },
  },
  CreateWorkspaceAccountDto: {
    username: { minLength: 3, maxLength: 30, pattern: '^[a-zA-Z0-9._-]+$' },
    password: {
      minLength: 8,
      maxLength: 72,
      pattern: '^(?=.*[A-Za-z])(?=.*\\d).+$',
    },
    firstName: { minLength: 1, maxLength: 100 },
    middleName: { maxLength: 100 },
    lastName: { minLength: 1, maxLength: 100 },
    timezone: { maxLength: 64 },
  },
  CreateWorkspaceDto: {
    name: { minLength: 2, maxLength: 120 },
    slug: { minLength: 2, maxLength: 60 },
    description: { maxLength: 1000 },
  },
  CreateWorkspaceInvitationDto: {
    identifier: { minLength: 3, maxLength: 254 },
  },
  GdprEraseDto: { currentPassword: { minLength: 8, maxLength: 72 } },
  LoginDto: {
    password: { minLength: 8, maxLength: 72 },
    identifier: { minLength: 3, maxLength: 254 },
    deviceTokens: { maxItems: 10 },
  },
  LogoutDto: { refreshToken: { minLength: 20, maxLength: 512 } },
  PlaylistItemInputDto: {
    arrangementName: { minLength: 1, maxLength: 60 },
    startChapter: { minimum: 1, maximum: 200 },
    startVerse: { minimum: 1, maximum: 200 },
    endChapter: { minimum: 1, maximum: 200 },
    endVerse: { minimum: 1, maximum: 200 },
  },
  PutBibleChapterDto: {
    verses: { minItems: 1, maxItems: 200 },
    bookName: { minLength: 1, maxLength: 60 },
  },
  RefreshTokenDto: { refreshToken: { minLength: 20, maxLength: 512 } },
  SlideStyleDto: { textScale: { minimum: 50, maximum: 200 } },
  SongArrangementInputDto: {
    sectionKeys: { minItems: 1, maxItems: 200 },
    name: { minLength: 1, maxLength: 60 },
  },
  SongSectionInputDto: {
    slideStyles: { maxItems: 200 },
    slideShortcutKeys: { maxItems: 200, itemPattern: '^[0-9AC-SU-Z]$' },
    key: { pattern: '^[A-Za-z0-9_-]{1,40}$' },
    label: { minLength: 1, maxLength: 60 },
    lyrics: { minLength: 1, maxLength: 10000 },
  },
  TextBoxDto: {
    left: { minimum: 0, maximum: 90 },
    top: { minimum: 0, maximum: 90 },
    width: { minimum: 10, maximum: 100 },
    height: { minimum: 10, maximum: 100 },
  },
  UpdateAppVersionDto: {
    version: { minLength: 1, maxLength: 50 },
    description: { maxLength: 2000 },
    downloadUrl: { maxLength: 2048 },
  },
  UpdateAuthUserEmailDto: { currentPassword: { minLength: 8, maxLength: 72 } },
  UpdateAuthUserInfoDto: {
    firstName: { minLength: 1, maxLength: 100 },
    middleName: { maxLength: 100 },
    lastName: { minLength: 1, maxLength: 100 },
    timezone: { maxLength: 64 },
  },
  UpdateAuthUsernameDto: {
    username: { minLength: 3, maxLength: 30, pattern: '^[a-zA-Z0-9._-]+$' },
  },
  UpdateAuthUserPasswordDto: {
    currentPassword: { minLength: 8, maxLength: 72 },
    newPassword: {
      minLength: 8,
      maxLength: 72,
      pattern: '^(?=.*[A-Za-z])(?=.*\\d).+$',
    },
  },
  UpdateBackgroundDto: { name: { minLength: 1, maxLength: 60 } },
  UpdateDefaultStyleDto: { textScale: { minimum: 50, maximum: 200 } },
  UpdateDeviceTokenDto: {
    token: { minLength: 1, maxLength: 512 },
    deviceOsVersion: { minLength: 1, maxLength: 50 },
  },
  UpdateMediaDto: { name: { minLength: 1, maxLength: 80 } },
  UpdatePasswordDto: {
    newPassword: {
      minLength: 8,
      maxLength: 72,
      pattern: '^(?=.*[A-Za-z])(?=.*\\d).+$',
    },
  },
  UpdatePlaylistDto: {
    items: { maxItems: 100 },
    name: { minLength: 1, maxLength: 120 },
    serviceDate: { maxLength: 10 },
    expectedSyncVersion: { minimum: 1 },
  },
  UpdateSongDto: {
    title: { minLength: 1, maxLength: 200 },
    artist: { maxLength: 200 },
    sections: { minItems: 1 },
    arrangements: { minItems: 1 },
    expectedSyncVersion: { minimum: 1 },
  },
  UpdateStyleDto: {
    name: { minLength: 1, maxLength: 60 },
    textScale: { minimum: 50, maximum: 200 },
  },
  UpdateUserDto: {
    username: { minLength: 3, maxLength: 30, pattern: '^[a-zA-Z0-9._-]+$' },
    firstName: { minLength: 1, maxLength: 100 },
    middleName: { maxLength: 100 },
    lastName: { minLength: 1, maxLength: 100 },
    timezone: { maxLength: 64 },
  },
  UpdateWorkspaceDto: {
    name: { minLength: 2, maxLength: 120 },
    slug: { minLength: 2, maxLength: 60 },
    description: { maxLength: 1000 },
  },
  UpdateWorkspaceMembershipDto: { notes: { maxLength: 1000 } },
} as const satisfies {
  readonly [Schema in keyof components['schemas']]?: Readonly<
    Record<string, FieldConstraints>
  >;
};

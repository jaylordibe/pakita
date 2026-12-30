// Generated from apps/api/openapi.json by scripts/generate-api-enums.mjs.
// Do not edit: run `pnpm generate:api`.
import type { components } from './openapi';

export const backgroundKindValues = [
  'solid',
  'gradient',
  'image',
  'video',
] as const satisfies ReadonlyArray<components['schemas']['BackgroundKind']>;

export const bibleBookCodeValues = [
  'GEN',
  'EXO',
  'LEV',
  'NUM',
  'DEU',
  'JOS',
  'JDG',
  'RUT',
  '1SA',
  '2SA',
  '1KI',
  '2KI',
  '1CH',
  '2CH',
  'EZR',
  'NEH',
  'EST',
  'JOB',
  'PSA',
  'PRO',
  'ECC',
  'SNG',
  'ISA',
  'JER',
  'LAM',
  'EZK',
  'DAN',
  'HOS',
  'JOL',
  'AMO',
  'OBA',
  'JON',
  'MIC',
  'NAM',
  'HAB',
  'ZEP',
  'HAG',
  'ZEC',
  'MAL',
  'MAT',
  'MRK',
  'LUK',
  'JHN',
  'ACT',
  'ROM',
  '1CO',
  '2CO',
  'GAL',
  'EPH',
  'PHP',
  'COL',
  '1TH',
  '2TH',
  '1TI',
  '2TI',
  'TIT',
  'PHM',
  'HEB',
  'JAS',
  '1PE',
  '2PE',
  '1JN',
  '2JN',
  '3JN',
  'JUD',
  'REV',
  'TOB',
  'JDT',
  'ESG',
  'WIS',
  'SIR',
  'BAR',
  'LJE',
  'S3Y',
  'SUS',
  'BEL',
  '1MA',
  '2MA',
  '3MA',
  '4MA',
  '1ES',
  '2ES',
  'MAN',
  'PS2',
] as const satisfies ReadonlyArray<components['schemas']['BibleBookCode']>;

export const defaultStyleKindValues = [
  'song',
  'bible',
] as const satisfies ReadonlyArray<components['schemas']['DefaultStyleKind']>;

export const errorCodeValues = [
  'TOKEN_MISSING',
  'TOKEN_INVALID',
  'TOKEN_EXPIRED',
  'TOKEN_REVOKED',
  'SESSION_INVALIDATED',
  'USER_INACTIVE',
  'INVALID_CREDENTIALS',
  'CURRENT_PASSWORD_INCORRECT',
  'REFRESH_TOKEN_INVALID',
  'INSUFFICIENT_ROLE',
  'ADMIN_SELF_TARGET_FORBIDDEN',
  'PASSWORD_CHANGE_REQUIRED',
  'PERMISSION_DENIED',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'VALIDATION_FAILED',
  'FK_REFERENCE_INVALID',
  'WORKSPACE_CONTEXT_MISSING',
  'RESOURCE_NOT_FOUND',
  'UNIQUE_CONSTRAINT_VIOLATION',
  'RESOURCE_CONFLICT',
  'LAST_OWNER_PROTECTED',
  'MEMBERSHIP_NOT_ACTIVE',
  'PLATFORM_ACCOUNT_CANNOT_JOIN_WORKSPACE',
  'WORKSPACE_MEMBER_CANNOT_HOLD_PLATFORM_ROLE',
  'ROLE_NOT_ASSIGNABLE',
  'INVITATION_INVALID',
  'INVITATION_EXPIRED',
  'FILE_NOT_ATTACHABLE',
  'FILE_NOT_RELEASABLE',
  'FILE_CONTENT_INVALID',
  'FILE_QUOTA_EXCEEDED',
  'FILE_NOT_UPLOADED',
  'MEDIA_IN_USE',
  'MEDIA_QUOTA_EXCEEDED',
  'RATE_LIMITED',
  'EXTERNAL_SERVICE_UNAVAILABLE',
  'INTERNAL_ERROR',
] as const satisfies ReadonlyArray<components['schemas']['ErrorCode']>;

export const mediaKindValues = [
  'video',
  'image',
] as const satisfies ReadonlyArray<components['schemas']['MediaKind']>;

export const playlistItemKindValues = [
  'song',
  'passage',
] as const satisfies ReadonlyArray<components['schemas']['PlaylistItemKind']>;

export const songSectionKindValues = [
  'verse',
  'chorus',
  'bridge',
  'intro',
  'outro',
  'custom',
] as const satisfies ReadonlyArray<components['schemas']['SongSectionKind']>;

export const themeBackgroundValues = [
  'solid',
  'dusk',
  'dawn',
  'ocean',
  'forest',
  'slate',
] as const satisfies ReadonlyArray<components['schemas']['ThemeBackground']>;

export const themeFontValues = [
  'sans',
  'serif',
  'rounded',
  'condensed',
] as const satisfies ReadonlyArray<components['schemas']['ThemeFont']>;

export const themeTextAlignValues = [
  'center',
  'left',
] as const satisfies ReadonlyArray<components['schemas']['ThemeTextAlign']>;

export const themeTextVerticalAlignValues = [
  'top',
  'middle',
  'bottom',
] as const satisfies ReadonlyArray<
  components['schemas']['ThemeTextVerticalAlign']
>;

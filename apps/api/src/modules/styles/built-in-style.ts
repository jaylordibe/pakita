import { DefaultStyleKind } from '../../common/enums/default-style-kind.enum';
import {
  ThemeFont,
  ThemeTextAlign,
  ThemeTextVerticalAlign,
} from '../../common/enums/theme.enum';

/**
 * The look a new workspace's two default styles start with: white sans text,
 * centered in the whole screen less a 5% margin. The desktop draws the same
 * before its first synchronisation (`DEFAULT_THEME_LOOK`).
 */
export const BUILT_IN_LOOK = {
  textColor: '#ffffff',
  font: ThemeFont.SANS,
  textScale: 100,
  textAlign: ThemeTextAlign.CENTER,
  textBoxLeft: 5,
  textBoxTop: 5,
  textBoxWidth: 90,
  textBoxHeight: 90,
  textVerticalAlign: ThemeTextVerticalAlign.MIDDLE,
} as const;

/** What a workspace's own default style of each kind is first called. */
export const FIRST_STYLE_NAME: Readonly<Record<DefaultStyleKind, string>> = {
  [DefaultStyleKind.SONG]: 'Songs',
  [DefaultStyleKind.BIBLE]: 'Bible',
};

/** The column that marks a kind's default style. */
export const DEFAULT_FLAG = {
  [DefaultStyleKind.SONG]: 'isSongDefault',
  [DefaultStyleKind.BIBLE]: 'isBibleDefault',
} as const;

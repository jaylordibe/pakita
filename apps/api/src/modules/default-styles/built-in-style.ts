import { DefaultStyleKind } from '../../common/enums/default-style-kind.enum';
import {
  ThemeFont,
  ThemeTextAlign,
  ThemeTextVerticalAlign,
} from '../../common/enums/theme.enum';
import type { DefaultStyleSource } from './dto/default-style-response.dto';

/**
 * The look of a kind of slide in a workspace that never set its default
 * style: white sans text, centered in the whole screen less a 5% margin. The desktop draws the same before its first synchronisation
 * (`DEFAULT_THEME_LOOK`).
 */
export function builtInStyle(
  workspaceId: string,
  kind: DefaultStyleKind,
): DefaultStyleSource {
  return {
    id: null,
    workspaceId,
    kind,
    textColor: '#ffffff',
    font: ThemeFont.SANS,
    textScale: 100,
    textAlign: ThemeTextAlign.CENTER,
    textBoxLeft: 5,
    textBoxTop: 5,
    textBoxWidth: 90,
    textBoxHeight: 90,
    textVerticalAlign: ThemeTextVerticalAlign.MIDDLE,
    syncVersion: 0,
  };
}

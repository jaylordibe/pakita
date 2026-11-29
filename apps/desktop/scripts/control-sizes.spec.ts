import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

// Controls (buttons, fields, drop-downs) take their size from one scale in
// the renderer's style.css: .size-xs / .size-sm / .size-md on a control or a
// container. This keeps components from sizing a control themselves, which
// is how the sizes drifted apart before.
const renderer = join(__dirname, '../src/renderer/src');

function vueFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return vueFiles(path);
    return entry.name.endsWith('.vue') ? [path] : [];
  });
}

/** Every `selector { body }` rule in a file's <style> blocks. */
function styleRules(source: string): Array<{ selector: string; body: string }> {
  const styles = [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)]
    .map((match) => match[1]!)
    .join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  return [...styles.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    selector: match[1]!.trim(),
    body: match[2]!,
  }));
}

const CONTROL = /(^|[\s,>+~(])(button|input|select)(?![\w-])/;
const SIZE = /(^|[\s;])(font-size|height|min-height)\s*:/;
const SCALE = /--control-(height|font|pad|radius)\s*:/;

describe('control sizes', () => {
  const files = vueFiles(renderer);

  it('finds the components', () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it.each(files.map((file) => [file.slice(renderer.length + 1), file]))(
    '%s sizes no control itself',
    (_name, file) => {
      const offences = styleRules(readFileSync(file, 'utf8'))
        .filter(
          ({ selector, body }) =>
            SCALE.test(body) || (CONTROL.test(selector) && SIZE.test(body)),
        )
        .map(({ selector }) => selector);
      expect(offences).toEqual([]);
    },
  );
});

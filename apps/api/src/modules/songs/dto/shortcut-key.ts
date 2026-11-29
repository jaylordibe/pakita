import { registerDecorator, ValidationOptions } from 'class-validator';

/**
 * The keys a slide can be given: 1–9, 0 and the letters, except B and T,
 * which the live controls use (blackout, hide text). Stored in capitals.
 */
export const SHORTCUT_KEY_PATTERN = /^[0-9AC-SU-Z]$/;

/** A key as stored: one character, in capitals; anything else as sent. */
export function normaliseShortcutKey(key: unknown): unknown {
  return typeof key === 'string' ? key.toUpperCase() : key;
}

// An array whose every entry is a shortcut key or null: a list by slide
// position where a gap means "no key here".
export function IsShortcutKeyOrNullArray(
  validationOptions?: ValidationOptions,
) {
  return (object: object, propertyName: string): void => {
    registerDecorator({
      name: 'isShortcutKeyOrNullArray',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return (
            Array.isArray(value) &&
            value.every(
              (entry) =>
                entry === null ||
                (typeof entry === 'string' && SHORTCUT_KEY_PATTERN.test(entry)),
            )
          );
        },
        defaultMessage(): string {
          return '$property must be an array of nulls and keys: 1–9, 0, or a letter other than B and T';
        },
      },
    });
  };
}

import { registerDecorator, ValidationOptions } from 'class-validator';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// An array whose every entry is a UUID or null: a list where a gap means
// "none here" (a song section's slide themes, by slide position).
export function IsUuidOrNullArray(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string): void => {
    registerDecorator({
      name: 'isUuidOrNullArray',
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
                (typeof entry === 'string' && UUID.test(entry)),
            )
          );
        },
        defaultMessage(): string {
          return '$property must be an array of UUIDs or nulls';
        },
      },
    });
  };
}

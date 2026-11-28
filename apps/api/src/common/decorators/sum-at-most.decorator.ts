import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';

// Cross-field guard: the decorated number plus the sibling named in
// `otherProperty` must not exceed `maximum` (a box's left edge plus its width
// stays on the screen).
//
// Passes when either value is not a number: each field's own validators
// report that, so this only enforces the sum.
export function SumAtMost(
  otherProperty: string,
  maximum: number,
  validationOptions?: ValidationOptions,
) {
  return (object: object, propertyName: string): void => {
    registerDecorator({
      name: 'sumAtMost',
      target: object.constructor,
      propertyName,
      constraints: [otherProperty, maximum],
      options: validationOptions,
      validator: {
        validate(value: unknown, args: ValidationArguments): boolean {
          const [otherName, limit] = args.constraints as [string, number];
          const other = (args.object as Record<string, unknown>)[otherName];
          if (typeof value !== 'number' || typeof other !== 'number') {
            return true;
          }
          return value + other <= limit;
        },
        defaultMessage(args: ValidationArguments): string {
          const [otherName, limit] = args.constraints as [string, number];
          return `$property plus ${otherName} must be at most ${limit}`;
        },
      },
    });
  };
}

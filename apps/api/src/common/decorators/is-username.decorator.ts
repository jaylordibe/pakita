import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

const MIN_LENGTH = 3;
const MAX_LENGTH = 30;
const PATTERN = /^[a-zA-Z0-9._-]+$/;

/**
 * The username rule, once, for every DTO that sets one. The schema is stated
 * here because the Swagger plugin reads validators only where they are written.
 */
export function IsUsername(options: {
  isRequired: boolean;
}): PropertyDecorator {
  return applyDecorators(
    ApiProperty({
      minLength: MIN_LENGTH,
      maxLength: MAX_LENGTH,
      pattern: PATTERN.source,
      required: options.isRequired,
    }),
    IsString(),
    MinLength(MIN_LENGTH),
    MaxLength(MAX_LENGTH),
    Matches(PATTERN, {
      message:
        'username may only contain letters, numbers, dot, underscore, dash',
    }),
  );
}

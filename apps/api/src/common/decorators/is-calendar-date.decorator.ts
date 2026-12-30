import { applyDecorators } from '@nestjs/common';
import { IsDateString, Matches } from 'class-validator';

/**
 * A real calendar date starting `YYYY-MM-DD`, for `toDateOnly` to store. ISO
 * 8601 also allows a bare year, a week date and a day number, which
 * `@IsDateString` accepts and that function cannot read.
 */
export function IsCalendarDate(): PropertyDecorator {
  return applyDecorators(
    IsDateString({ strict: true }),
    Matches(/^\d{4}-\d{2}-\d{2}/, {
      message: '$property must be a date in the form YYYY-MM-DD',
    }),
  );
}

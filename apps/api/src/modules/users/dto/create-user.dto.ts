import { IsCalendarDate } from '../../../common/decorators/is-calendar-date.decorator';
import { IsAccountPassword } from '../../../common/decorators/is-account-password.decorator';
import { IsUsername } from '../../../common/decorators/is-username.decorator';
import { Gender } from '../../../common/enums/gender.enum';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

// An administrator creates the account and chooses this first password; the
// person must replace it at their first sign-in.
export class CreateUserDto {
  @IsEmail()
  email!: string;

  @IsOptional()
  @IsUsername({ isRequired: false })
  username?: string;

  @IsAccountPassword()
  password!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  firstName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  middleName?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  lastName!: string;

  @IsOptional()
  @IsEnum(Gender)
  gender?: Gender;

  /** A calendar date, `YYYY-MM-DD`; a time after it is ignored. */
  @ApiPropertyOptional({ format: 'date' })
  @IsOptional()
  @IsCalendarDate()
  birthday?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;
}

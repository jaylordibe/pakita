import { IsUsername } from '../../../common/decorators/is-username.decorator';

// Not picked from `CreateUserDto`, whose `username` is optional: a picked
// property keeps its `@IsOptional()`, and a body without it would pass.
export class UpdateAuthUsernameDto {
  @IsUsername({ isRequired: true })
  username!: string;
}

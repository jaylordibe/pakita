import { IsCheckedPassword } from '../../../common/decorators/is-checked-password.decorator';

export class CloseAccountDto {
  @IsCheckedPassword()
  currentPassword!: string;
}

import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateStyleDto } from './create-style.dto';

/** Every field is optional; what is sent replaces what is stored. */
export class UpdateStyleDto extends PartialType(
  OmitType(CreateStyleDto, ['id']),
) {}

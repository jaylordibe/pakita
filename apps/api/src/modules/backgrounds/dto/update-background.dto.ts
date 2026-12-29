import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateBackgroundDto } from './create-background.dto';

/**
 * Every field is optional; what is sent replaces what is stored, and the
 * result must still be a whole background (a gradient names its gradient, an
 * image or video its media).
 */
export class UpdateBackgroundDto extends PartialType(
  OmitType(CreateBackgroundDto, ['id']),
) {}

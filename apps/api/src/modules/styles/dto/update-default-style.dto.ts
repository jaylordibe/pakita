import { PickType } from '@nestjs/swagger';
import { CreateStyleDto } from './create-style.dto';

/**
 * A default style's look, written whole: how the workspace's slides of its
 * kind look where they set nothing of their own.
 */
export class UpdateDefaultStyleDto extends PickType(CreateStyleDto, [
  'textColor',
  'font',
  'textScale',
  'textAlign',
  'textBox',
]) {}

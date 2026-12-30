import { ApiProperty } from '@nestjs/swagger';
import { ErrorCode } from '../errors/error-code.enum';

/**
 * The body of every error response (src/common/errors/README.md). Published
 * as the `default` response of every operation.
 */
export class ErrorResponseDto {
  statusCode!: number;

  /** The status's reason phrase, such as `Not Found`. */
  error!: string;

  /** What clients act on. A later server may send a code not listed here. */
  @ApiProperty({ enum: ErrorCode, enumName: 'ErrorCode' })
  errorCode!: ErrorCode;

  /** For people; it may be re-worded. */
  message!: string;

  /** Its shape depends on `errorCode`; null for most. */
  @ApiProperty({
    nullable: true,
    oneOf: [
      { type: 'object', additionalProperties: true },
      { type: 'array', items: { type: 'object', additionalProperties: true } },
    ],
  })
  details!: unknown;

  path!: string;

  timestamp!: string;

  requestId?: string;
}

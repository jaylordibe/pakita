import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class LogoutDto {
  /**
   * The refresh token held by this device, so the session chain is closed and
   * not just the access token.
   *
   * Enough on its own: no access token is needed beside it. Optional only for
   * a client that has already discarded it (or never stored one), which then
   * sends its access token as the bearer. That revokes the access token alone
   * and leaves the refresh token able to mint a new one, so clients SHOULD
   * send this.
   */
  @IsOptional()
  @IsString()
  @MinLength(20)
  @MaxLength(512)
  refreshToken?: string;
}

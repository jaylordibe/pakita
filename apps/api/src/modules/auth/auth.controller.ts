import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiSecurity,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { ExtractJwt } from 'passport-jwt';
import { AllowedWhilePasswordChangeRequired } from '../../common/decorators/allowed-while-password-change-required.decorator';
import { AuthenticatedOnly } from '../../common/decorators/authenticated-only.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { ThrottleSignIn } from '../../common/decorators/throttle-sign-in.decorator';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { LoginResponseDto } from './dto/login-response.dto';
import { PasswordSignInResponseDto } from './dto/password-sign-in-response.dto';
import { LogoutDto } from './dto/logout.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { readRefreshTokenContext } from './refresh-token-context';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  // Accounts are created by an administrator (`POST /users`); there is no
  // public sign-up. Beyond these throttles, failed sign-ins are also limited
  // per account from every address (`SignInFailureLimitService`).
  @Post('login')
  @Public()
  @ThrottleSignIn()
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: PasswordSignInResponseDto })
  login(
    @Body() dto: LoginDto,
    @Req() request: Request,
  ): Promise<PasswordSignInResponseDto> {
    return this.authService.login(dto, readRefreshTokenContext(request));
  }

  /**
   * Exchanges a refresh token for a new access + refresh pair.
   *
   * `@Public()` by necessity: a client arrives here precisely because its
   * access token has expired, so it has no bearer credential to present. The
   * refresh token in the body IS the credential. A legitimate client
   * refreshes once per access-token lifetime, so 10/min per IP is ample.
   */
  @Post('refresh')
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: LoginResponseDto })
  refresh(
    @Body() dto: RefreshTokenDto,
    @Req() request: Request,
  ): Promise<LoginResponseDto> {
    return this.authService.refresh(
      dto.refreshToken,
      readRefreshTokenContext(request),
    );
  }

  /**
   * Ends this device's session; other devices stay signed in. Send the
   * refresh token, and the access token as the bearer when there is one: each
   * is revoked. Neither is required beside the other, but one is.
   *
   * `@Public()` by necessity, as `refresh` is: a client often signs out after
   * its access token has expired, and the refresh token in the body IS the
   * credential. An unknown refresh token is answered like any other, so this
   * never says whether a token is genuine.
   */
  @Post('logout')
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.NO_CONTENT)
  // Either with the bearer or without it.
  @ApiBearerAuth()
  @ApiSecurity({})
  @ApiUnauthorizedResponse({
    description: 'No refresh token, and no valid access token either',
  })
  async logout(@Body() dto: LogoutDto, @Req() request: Request): Promise<void> {
    await this.authService.logout(
      dto.refreshToken,
      ExtractJwt.fromAuthHeaderAsBearerToken()(request) ?? undefined,
    );
  }

  // "Sign me out everywhere" — invalidates every active access token via the
  // passwordChangedAt mechanism AND revokes every refresh token the user holds.
  // Use when the user suspects their account is compromised but isn't ready to
  // change their password yet.
  @Post('logout-all')
  @AuthenticatedOnly()
  @AllowedWhilePasswordChangeRequired()
  @ApiBearerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  async logoutAll(
    @CurrentUser() currentUser: AuthenticatedUser,
  ): Promise<void> {
    await this.authService.logoutAll(currentUser.id);
  }
}

import { AccountLinksService } from './account-links.service';
import { LinkDto, RequestResetDto, ResetDto } from './dto/link.dto';
import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { CurrentUser } from './current-user.decorator';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { JwtAuthGuard } from './jwt-auth.guard';
import type { JwtPayload } from './jwt-payload';

/** Altas por minuto por IP (AUTH_REGISTER_LIMIT, 10 por defecto). */
const registerLimit = () => Number(process.env.AUTH_REGISTER_LIMIT ?? 10);

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly links: AccountLinksService,
  ) {}

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('forgot-password')
  forgot(@Body() dto: RequestResetDto) {
    return this.links.request('reset', dto.email);
  }

  @UseGuards(JwtAuthGuard, ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('request-verification')
  verify(@CurrentUser() user: JwtPayload) {
    return this.links.request('verify', user.sub);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('reset-password')
  reset(@Body() dto: ResetDto) {
    return this.links.consume(dto.token, 'reset', dto.password);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('verify-email')
  confirm(@Body() dto: LinkDto) {
    return this.links.consume(dto.token, 'verify');
  }

  // Contra fuerza bruta y altas masivas: 10 intentos por minuto por IP.
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: registerLimit, ttl: 60_000 } })
  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  // Contra fuerza bruta y altas masivas: 10 intentos por minuto por IP.
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  me(@CurrentUser() user: JwtPayload) {
    return this.auth.me(user.sub);
  }
}

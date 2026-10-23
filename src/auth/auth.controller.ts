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
  constructor(private readonly auth: AuthService) {}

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

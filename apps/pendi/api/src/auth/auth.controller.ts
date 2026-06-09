import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AuthResponse, Credentials, SignupRequest, User } from '@pendi/types';
import { StoreService } from '../store/store.service';
import { AuthService } from './auth.service';
import { AuthGuard, CurrentUserId } from './auth.guard';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly store: StoreService,
  ) {}

  @Post('signup')
  async signup(@Body() body: unknown): Promise<AuthResponse> {
    const parsed = SignupRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const { name, email, password } = parsed.data;
    if (await this.store.getUserByEmail(email)) {
      throw new ConflictException('That email is already registered');
    }
    const id = randomUUID();
    await this.store.createUser({
      id,
      email,
      name,
      passwordHash: this.auth.hashPassword(password),
    });
    return { token: this.auth.sign(id), user: { id, email, name } };
  }

  @Post('login')
  async login(@Body() body: unknown): Promise<AuthResponse> {
    const parsed = Credentials.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const user = await this.store.getUserByEmail(parsed.data.email);
    if (
      !user ||
      !this.auth.verifyPassword(parsed.data.password, user.passwordHash)
    ) {
      throw new UnauthorizedException('Invalid email or password');
    }
    return {
      token: this.auth.sign(user.id),
      user: { id: user.id, email: user.email, name: user.name },
    };
  }

  @Get('me')
  @UseGuards(AuthGuard)
  async me(@CurrentUserId() userId: string): Promise<User> {
    const user = await this.store.getUserById(userId);
    if (!user) throw new UnauthorizedException();
    return { id: user.id, email: user.email, name: user.name };
  }
}

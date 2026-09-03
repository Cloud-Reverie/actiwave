import { Body, Controller, HttpCode, Post } from "@nestjs/common";
import { Public } from "../../common/decorators/public.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { AuthService, type AuthResult } from "./auth.service";
import { LoginSchema, type LoginInput } from "./dto/login.dto";
import { RegisterSchema, type RegisterInput } from "./dto/register.dto";

@Public()
@Controller("auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post("register")
  async register(
    @Body(new ZodValidationPipe(RegisterSchema)) input: RegisterInput,
  ): Promise<AuthResult> {
    return this.auth.register(input);
  }

  @Post("login")
  @HttpCode(200)
  async login(
    @Body(new ZodValidationPipe(LoginSchema)) input: LoginInput,
  ): Promise<AuthResult> {
    return this.auth.login(input);
  }
}

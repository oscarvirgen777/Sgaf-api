
import {
  Body,
  Controller,
  Get,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';

import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { JwtAuthGuard } from './guards/jwt-auth/jwt-auth.guard';
import { RolesGuard } from './guards/roles/roles.guard';
import { Roles } from './decorators/roles.decorator';

interface AuthenticatedRequest {
  user: {
    id: string;
    email: string;
    role: string;
    status: string;
  };
}

@ApiTags('Autenticación')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
  ) {}

  @Post('login')
  @ApiOperation({ summary: 'Iniciar sesión' })
  @ApiResponse({
    status: 201,
    description: 'Inicio de sesión exitoso.',
  })
  @ApiResponse({
    status: 401,
    description: 'Credenciales inválidas o cuenta sin acceso.',
  })
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  @Get('profile')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Consultar perfil, rol y estado del usuario autenticado',
  })
  @ApiResponse({
    status: 200,
    description: 'Perfil del usuario autenticado.',
  })
  @ApiResponse({
    status: 401,
    description: 'Token inválido o cuenta sin acceso.',
  })
  getProfile(@Req() request: AuthenticatedRequest) {
    return {
      message: 'Perfil del usuario autenticado.',
      user: request.user,
    };
  }

  @Get('admin-test')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Probar acceso exclusivo de administrador',
  })
  adminTest(@Req() request: AuthenticatedRequest) {
    return {
      message: 'Acceso administrativo autorizado.',
      user: request.user,
    };
  }
}

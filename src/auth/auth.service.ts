
import {
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';

import { PrismaService } from '../prisma/prisma.service';
import { LoginDto } from './dto/login.dto';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {}

  async login(dto: LoginDto) {
    const email = dto.email.trim().toLowerCase();

    const user = await this.prisma.user.findUnique({
      where: {
        email,
      },
    });

    if (!user) {
      throw new UnauthorizedException(
        'Correo o contraseña incorrectos.',
      );
    }

    const passwordIsValid = await bcrypt.compare(
      dto.password,
      user.passwordHash,
    );

    if (!passwordIsValid) {
      throw new UnauthorizedException(
        'Correo o contraseña incorrectos.',
      );
    }

    if (user.status !== 'ACTIVE') {
      const messages: Record<string, string> = {
        PENDING_APPROVAL:
          'Tu cuenta está pendiente de aprobación.',

        SUSPENDED_FOR_DEBT:
          'Tu cuenta está suspendida por adeudos vencidos. Regulariza tus pagos para recuperar el acceso.',

        SUSPENDED_ADMINISTRATIVE:
          'Tu cuenta está suspendida por una decisión administrativa. Contacta con la administración escolar.',

        INACTIVE:
          'Tu cuenta está inactiva.',
      };

      throw new UnauthorizedException(
        messages[user.status] ??
          'Tu cuenta no tiene acceso al sistema.',
      );
    }

    const payload = {
      sub: user.id,
      email: user.email,
      role: user.role,
    };

    const accessToken = await this.jwtService.signAsync(
      payload,
    );

    return {
      message: 'Inicio de sesión exitoso.',
      accessToken,
      tokenType: 'Bearer',
      expiresIn: 3600,
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role,
        status: user.status,
      },
    };
  }
}

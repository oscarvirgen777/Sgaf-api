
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

  /**
   * Genera un token temporal exclusivo para pagar
   * la obligación inicial de inscripción.
   */
  async createRegistrationPaymentToken(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: {
        id: userId,
      },
      select: {
        id: true,
        role: true,
        status: true,
        student: {
          select: {
            id: true,
          },
        },
      },
    });

    if (
      !user ||
      user.role !== 'STUDENT' ||
      user.status !== 'PENDING_APPROVAL' ||
      !user.student
    ) {
      throw new UnauthorizedException(
        'No se puede generar autorización para este registro.',
      );
    }

    const accessToken = await this.jwtService.signAsync(
      {
        sub: user.id,
        purpose: 'REGISTRATION_PAYMENT',
      },
      {
        expiresIn: 1800,
        algorithm: 'HS256',
      },
    );

    return {
      accessToken,
      tokenType: 'Bearer',
      expiresIn: 1800,
    };
  }

  /**
   * Valida el token temporal y comprueba que
   * el estudiante todavía esté pendiente de aprobación.
   */
  async validateRegistrationPaymentToken(token: string) {
    let payload: {
      sub?: string;
      purpose?: string;
    };

    try {
      payload = await this.jwtService.verifyAsync(token, {
        algorithms: ['HS256'],
      });
    } catch {
      throw new UnauthorizedException(
        'La autorización de pago es inválida o ha expirado.',
      );
    }

    if (
      payload.purpose !== 'REGISTRATION_PAYMENT' ||
      typeof payload.sub !== 'string'
    ) {
      throw new UnauthorizedException(
        'El token no está autorizado para realizar pagos de inscripción.',
      );
    }

    const user = await this.prisma.user.findUnique({
      where: {
        id: payload.sub,
      },
      select: {
        id: true,
        email: true,
        role: true,
        status: true,
        student: {
          select: {
            id: true,
          },
        },
      },
    });

    if (
      !user ||
      user.role !== 'STUDENT' ||
      user.status !== 'PENDING_APPROVAL' ||
      !user.student
    ) {
      throw new UnauthorizedException(
        'La cuenta ya no está autorizada para este proceso.',
      );
    }

    return {
      id: user.id,
      email: user.email,
      role: user.role,
      status: user.status,
      studentId: user.student.id,
    };
  }
}

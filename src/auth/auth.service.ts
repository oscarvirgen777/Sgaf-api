
import {
  Injectable,
  UnauthorizedException,
  Inject,
  forwardRef,
} from '@nestjs/common';

import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';

import { PrismaService } from '../prisma/prisma.service';
import { LoginDto } from './dto/login.dto';

// Servicio de pagos utilizado para crear o recuperar
// automáticamente los checkouts de obligaciones vencidas.
import { PaymentsService } from '../payments/payments.service';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,

    // forwardRef resuelve la dependencia circular entre
    // AuthService y PaymentsService.
    @Inject(forwardRef(() => PaymentsService))
    private readonly paymentsService: PaymentsService,
  ) {}

  /**
   * Consulta las obligaciones vencidas del estudiante.
   *
   * Para cada obligación:
   * 1. Busca un checkout pendiente existente.
   * 2. Si no existe un pago pendiente, solicita uno nuevo a MockPay.
   * 3. Recupera la URL para incluirla en la respuesta 401.
   *
   * Este proceso se ejecuta después de validar las credenciales.
   * El estudiante no necesita un JWT para generar su checkout.
   */
  private async getOverduePaymentDetails(userId: string) {
    const student = await this.prisma.student.findUnique({
      where: {
        userId,
      },
      select: {
        obligations: {
          where: {
            status: 'OVERDUE',
          },
          orderBy: {
            dueDate: 'asc',
          },
          select: {
            id: true,
            description: true,
            amount: true,
            dueDate: true,
          },
        },
      },
    });

    // Si no tiene perfil o no existen obligaciones vencidas,
    // no hay información de pago que devolver.
    if (!student || student.obligations.length === 0) {
      return null;
    }

    // Procesar las obligaciones y recuperar o generar sus checkouts.
    const obligations = await Promise.all(
      student.obligations.map(async (obligation) => {
        let paymentUrl: string | null = null;

        try {
          // Busca un checkout existente o genera uno nuevo.
          paymentUrl =
            await this.paymentsService.getOrCreateOverdueCheckout(
              obligation.id,
            );
        } catch (error) {
          // Si MockPay no está disponible o ocurre otro error,
          // el login seguirá devolviendo el 401 de cuenta suspendida.
          // No se inventa ni se devuelve una URL falsa.
          console.error(
            `[Auth] No se pudo obtener el checkout de la obligación ${obligation.id}:`,
            error instanceof Error ? error.message : error,
          );

          paymentUrl = null;
        }

        return {
          description: obligation.description,
          amount: Number(obligation.amount),
          dueDate: obligation.dueDate,
          paymentUrl,
        };
      }),
    );

    // Calcular el total de las obligaciones vencidas.
    const totalOverdue = obligations.reduce(
      (total, obligation) => total + obligation.amount,
      0,
    );

    return {
      totalOverdue,
      currency: 'MXN',
      obligations,
    };
  }

  /**
   * Verifica las credenciales y genera el JWT de acceso.
   */
  async login(dto: LoginDto) {
    // Normalizar el correo electrónico.
    const email = dto.email.trim().toLowerCase();

    // Buscar al usuario por correo.
    const user = await this.prisma.user.findUnique({
      where: {
        email,
      },
    });

    // Si no existe el usuario, rechazar el inicio de sesión.
    if (!user) {
      throw new UnauthorizedException(
        'Correo o contraseña incorrectos.',
      );
    }

    // Comparar la contraseña recibida con el hash almacenado.
    const passwordIsValid = await bcrypt.compare(
      dto.password,
      user.passwordHash,
    );

    if (!passwordIsValid) {
      throw new UnauthorizedException(
        'Correo o contraseña incorrectos.',
      );
    }

    // Verificar el estado de la cuenta después de validar
    // correctamente las credenciales.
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

      const message =
        messages[user.status] ??
        'Tu cuenta no tiene acceso al sistema.';

      // Las cuentas suspendidas por adeudos reciben
      // información de sus obligaciones vencidas.
      if (user.status === 'SUSPENDED_FOR_DEBT') {
        const paymentDetails =
          user.role === 'STUDENT'
            ? await this.getOverduePaymentDetails(user.id)
            : null;

        throw new UnauthorizedException({
          message,
          error: 'Unauthorized',
          statusCode: 401,
          ...(paymentDetails ? { paymentDetails } : {}),
        });
      }

      // Los demás estados conservan su respuesta original.
      throw new UnauthorizedException(message);
    }

    // Generación del JWT normal para usuarios activos.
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
   * Valida el token temporal de pago de inscripción.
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

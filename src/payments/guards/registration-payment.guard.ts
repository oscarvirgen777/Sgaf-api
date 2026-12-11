
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import { AuthService } from '../../auth/auth.service';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class RegistrationPaymentGuard implements CanActivate {
  constructor(
    private readonly authService: AuthService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(
    context: ExecutionContext,
  ): Promise<boolean> {
    const request = context.switchToHttp().getRequest();

    const authorization =
      request.headers.authorization;

    if (!authorization) {
      throw new UnauthorizedException(
        'Se requiere autorización para realizar el pago.',
      );
    }

    const [scheme, token, ...extra] =
      authorization.split(' ');

    if (
      scheme !== 'Bearer' ||
      !token ||
      extra.length > 0
    ) {
      throw new UnauthorizedException(
        'Formato de autorización inválido.',
      );
    }

    const user =
      await this.authService.validateRegistrationPaymentToken(
        token,
      );

    const obligation =
      await this.prisma.obligation.findFirst({
        where: {
          studentId: user.studentId,
          category: 'ENROLLMENT',
          status: {
            in: ['PENDING', 'OVERDUE'],
          },
        },
        select: {
          id: true,
          amount: true,
          status: true,
        },
      });

    if (!obligation) {
      throw new UnauthorizedException(
        'No existe una obligación de inscripción pendiente de pago.',
      );
    }

    request.registrationPayment = {
      userId: user.id,
      studentId: user.studentId,
      obligationId: obligation.id,
    };

    return true;
  }
}

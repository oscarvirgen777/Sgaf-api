
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { randomBytes } from 'crypto';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

import { SimulateOnlinePaymentDto } from './dto/simulate-online-payment.dto';
import { CreateManualPaymentDto } from './dto/create-manual-payment.dto';
import { VerifyPaymentDto } from './dto/verify-payment.dto';

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
  ) {}

  // Bloquea una obligación durante la transacción actual.
 private async lockObligation(
  tx: Prisma.TransactionClient,
  obligationId: string,
) {
  await tx.$queryRaw`
    WITH lock_result AS MATERIALIZED (
      SELECT pg_advisory_xact_lock(
        hashtextextended(${obligationId}, 824731907)
      )
    )
    SELECT 1::int AS locked
    FROM lock_result
  `;
}
  // Simulación de pago en línea para inscripción inicial.
  async simulateOnlinePayment(
    dto: SimulateOnlinePaymentDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const student = await tx.student.findFirst({
        where: {
          enrollmentCode: dto.enrollmentCode.trim().toUpperCase(),
          user: {
            email: {
              equals: dto.email.trim().toLowerCase(),
              mode: 'insensitive',
            },
          },
        },
        include: {
          user: {
            select: {
              status: true,
            },
          },
        },
      });

      if (!student) {
        throw new NotFoundException(
          'No se encontró un estudiante con esos datos.',
        );
      }

      if (student.user.status !== 'PENDING_APPROVAL') {
        throw new ConflictException(
          'El pago en línea de inscripción inicial solo está disponible para cuentas pendientes de aprobación.',
        );
      }

      const obligation = await tx.obligation.findFirst({
        where: {
          studentId: student.id,
          category: 'ENROLLMENT',
          status: 'PENDING',
        },
        orderBy: {
          createdAt: 'asc',
        },
      });

      if (!obligation) {
        throw new ConflictException(
          'No existe una obligación de inscripción pendiente.',
        );
      }

      await this.lockObligation(tx, obligation.id);

      const currentObligation = await tx.obligation.findUnique({
        where: {
          id: obligation.id,
        },
      });

      if (
        !currentObligation ||
        currentObligation.status !== 'PENDING' ||
        currentObligation.category !== 'ENROLLMENT'
      ) {
        throw new ConflictException(
          'La obligación ya fue procesada o no admite este pago.',
        );
      }

      const existingPayment = await tx.payment.findFirst({
        where: {
          obligationId: currentObligation.id,
          status: {
            in: ['PENDING', 'APPROVED'],
          },
        },
      });

      if (existingPayment) {
        throw new ConflictException(
          'Ya existe un pago registrado para esta obligación.',
        );
      }

      const reference = `SIM-${randomBytes(6)
        .toString('hex')
        .toUpperCase()}`;

      const payment = await tx.payment.create({
        data: {
          obligationId: currentObligation.id,
          amount: currentObligation.amount,
          method: 'ONLINE',
          status: 'APPROVED',
          reference,
        },
        select: {
          id: true,
          amount: true,
          method: true,
          status: true,
          reference: true,
          createdAt: true,
        },
      });

      const updatedObligation = await tx.obligation.updateMany({
        where: {
          id: currentObligation.id,
          status: 'PENDING',
        },
        data: {
          status: 'PAID',
        },
      });

      if (updatedObligation.count !== 1) {
        throw new ConflictException(
          'No fue posible liquidar la obligación.',
        );
      }

      return {
        message: 'Pago simulado procesado correctamente.',
        payment: {
          ...payment,
          amount: Number(payment.amount),
          currency: 'MXN',
        },
        obligation: {
          id: currentObligation.id,
          description: currentObligation.description,
          status: 'PAID',
        },
        accountStatus: 'PENDING_APPROVAL',
        nextStep:
          'El pago fue registrado. Recepción debe aprobar la cuenta del estudiante.',
      };
    });
  }

  // Registro de pagos manuales en efectivo o transferencia.
  async createManualPayment(
    dto: CreateManualPaymentDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const initialObligation = await tx.obligation.findUnique({
        where: {
          id: dto.obligationId,
        },
      });

      if (!initialObligation) {
        throw new NotFoundException(
          'No se encontró la obligación indicada.',
        );
      }

      await this.lockObligation(tx, initialObligation.id);

      const obligation = await tx.obligation.findUnique({
        where: {
          id: initialObligation.id,
        },
      });

      if (!obligation) {
        throw new NotFoundException(
          'No se encontró la obligación indicada.',
        );
      }

      if (!['PENDING', 'OVERDUE'].includes(obligation.status)) {
        throw new ConflictException(
          'La obligación no admite nuevos pagos.',
        );
      }

      const existingPayment = await tx.payment.findFirst({
        where: {
          obligationId: obligation.id,
          status: 'PENDING',
        },
      });

      if (existingPayment) {
        throw new ConflictException(
          'Ya existe un pago pendiente de verificación para esta obligación.',
        );
      }

      const payment = await tx.payment.create({
        data: {
          obligationId: obligation.id,
          amount: obligation.amount,
          method: dto.method,
          status: 'PENDING',
          reference: dto.reference?.trim() || null,
        },
        select: {
          id: true,
          amount: true,
          method: true,
          status: true,
          reference: true,
          createdAt: true,
        },
      });

      return {
        message: 'Pago manual registrado y pendiente de verificación.',
        payment: {
          ...payment,
          amount: Number(payment.amount),
          currency: 'MXN',
        },
        obligation: {
          id: obligation.id,
          status: obligation.status,
        },
      };
    });
  }

  // Verificación de pagos manuales.
  async verifyPayment(
    paymentId: string,
    verifierId: string,
    dto: VerifyPaymentDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const initialPayment = await tx.payment.findUnique({
        where: {
          id: paymentId,
        },
        select: {
          id: true,
          obligationId: true,
        },
      });

      if (!initialPayment) {
        throw new NotFoundException(
          'No se encontró el pago indicado.',
        );
      }

      await this.lockObligation(tx, initialPayment.obligationId);

      const payment = await tx.payment.findUnique({
        where: {
          id: paymentId,
        },
        include: {
          obligation: true,
        },
      });

      if (!payment) {
        throw new NotFoundException(
          'No se encontró el pago indicado.',
        );
      }

      if (payment.status !== 'PENDING') {
        throw new ConflictException(
          'Este pago ya fue verificado anteriormente.',
        );
      }

      if (
        dto.status === 'APPROVED' &&
        !['PENDING', 'OVERDUE'].includes(
          payment.obligation.status,
        )
      ) {
        throw new ConflictException(
          'La obligación ya fue liquidada o no admite pagos.',
        );
      }

      const updatedPayment = await tx.payment.updateMany({
        where: {
          id: paymentId,
          status: 'PENDING',
        },
        data: {
          status: dto.status,
          verifiedById: verifierId,
          verifiedAt: new Date(),
        },
      });

      if (updatedPayment.count !== 1) {
        throw new ConflictException(
          'El pago ya fue procesado por otro usuario.',
        );
      }

      if (dto.status === 'APPROVED') {
        const updatedObligation = await tx.obligation.updateMany({
          where: {
            id: payment.obligationId,
            status: {
              in: ['PENDING', 'OVERDUE'],
            },
          },
          data: {
            status: 'PAID',
          },
        });

        if (updatedObligation.count !== 1) {
          throw new ConflictException(
            'No fue posible actualizar la obligación.',
          );
        }

        const student = await tx.student.findUnique({
          where: {
            id: payment.obligation.studentId,
          },
          select: {
            userId: true,
            obligations: {
              where: {
                status: 'OVERDUE',
              },
              select: {
                id: true,
              },
            },
          },
        });

        if (
          student &&
          student.obligations.length === 0
        ) {
          await tx.user.updateMany({
            where: {
              id: student.userId,
              status: 'SUSPENDED_FOR_DEBT',
            },
            data: {
              status: 'ACTIVE',
            },
          });
        }
      }

      const result = await tx.payment.findUnique({
        where: {
          id: paymentId,
        },
        select: {
          id: true,
          amount: true,
          method: true,
          status: true,
          reference: true,
          verifiedAt: true,
          verifiedBy: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              role: true,
            },
          },
          obligation: {
            select: {
              id: true,
              description: true,
              status: true,
            },
          },
        },
      });

      if (!result) {
        throw new NotFoundException(
          'No se encontró el pago después de verificarlo.',
        );
      }

      return {
        message:
          dto.status === 'APPROVED'
            ? 'Pago aprobado y obligación liquidada correctamente.'
            : 'Pago rechazado correctamente.',
        payment: {
          ...result,
          amount: Number(result.amount),
          currency: 'MXN',
        },
      };
    });
  }
}

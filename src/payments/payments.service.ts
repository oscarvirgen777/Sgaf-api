
import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';

import { ConfigService } from '@nestjs/config';

import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

import { CreateManualPaymentDto } from './dto/create-manual-payment.dto';
import { VerifyPaymentDto } from './dto/verify-payment.dto';
import { MockPayWebhookDto } from './dto/mockpay-webhook.dto';

interface MockPayCreateResponse {
  id_transaccion: string;
  checkout_url: string;
}

interface MockPayTransactionResponse {
  id: string;
  amount: number | string;
  currency: string;
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED';
  metadata: {
    order_id?: string;
  };
  merchantPublicKey: string;
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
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

  // Crear checkout de inscripción mediante MockPay.
  async createMockPayCheckout(obligationId: string) {
    const apiUrl =
      this.configService.get<string>('MOCKPAY_API_URL') ??
      'https://api-mock-payment.funvaltech.cloud';

    const secretKey =
      this.configService.get<string>('MOCKPAY_SECRET_KEY');

    const currency =
      this.configService.get<string>('MOCKPAY_CURRENCY') ??
      'MXN';

    if (!secretKey) {
      throw new InternalServerErrorException(
        'La integración de MockPay no está configurada.',
      );
    }

    // Crear primero el pago pendiente en nuestra base de datos.
    const payment = await this.prisma.$transaction(
      async (tx) => {
        const initialObligation =
          await tx.obligation.findUnique({
            where: { id: obligationId },
          });

        if (!initialObligation) {
          throw new NotFoundException(
            'No se encontró la obligación de inscripción.',
          );
        }

        await this.lockObligation(
          tx,
          initialObligation.id,
        );

        const obligation =
          await tx.obligation.findUnique({
            where: { id: obligationId },
          });

        if (!obligation) {
          throw new NotFoundException(
            'No se encontró la obligación de inscripción.',
          );
        }

        if (obligation.category !== 'ENROLLMENT') {
          throw new ConflictException(
            'Esta obligación no corresponde a una inscripción.',
          );
        }

        if (
          !['PENDING', 'OVERDUE'].includes(
            obligation.status,
          )
        ) {
          throw new ConflictException(
            'La obligación no admite nuevos pagos.',
          );
        }

        const existingPayment =
          await tx.payment.findFirst({
            where: {
              obligationId: obligation.id,
              status: 'PENDING',
            },
          });

        if (existingPayment) {
          throw new ConflictException(
            'Ya existe un pago pendiente para esta obligación.',
          );
        }

        return tx.payment.create({
          data: {
            obligationId: obligation.id,
            amount: obligation.amount,
            method: 'ONLINE',
            status: 'PENDING',
          },
          select: {
            id: true,
            amount: true,
            status: true,
          },
        });
      },
    );

    // Solicitar la transacción a MockPay.
    try {
      const response = await fetch(
        `${apiUrl.replace(/\/+$/, '')}/api/v1/payments`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${secretKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            amount: Number(payment.amount),
            currency,
            metadata: {
              order_id: payment.id,
            },
          }),
          signal: AbortSignal.timeout(15000),
        },
      );

      if (!response.ok) {
        throw new Error('MockPay rechazó la solicitud.');
      }

      const providerData =
        (await response.json()) as MockPayCreateResponse;

      if (
        typeof providerData.id_transaccion !== 'string' ||
        !providerData.id_transaccion ||
        typeof providerData.checkout_url !== 'string'
      ) {
        throw new Error('Respuesta inválida de MockPay.');
      }

      const checkoutUrl = new URL(
        providerData.checkout_url,
      );

      if (checkoutUrl.protocol !== 'https:') {
        throw new Error('URL de checkout no segura.');
      }

      const updatedPayment =
        await this.prisma.payment.update({
          where: { id: payment.id },
          data: {
            reference: providerData.id_transaccion,
          },
          select: {
            id: true,
            amount: true,
            method: true,
            status: true,
            reference: true,
          },
        });

      return {
        message:
          'Checkout de inscripción creado correctamente.',
        payment: {
          ...updatedPayment,
          amount: Number(updatedPayment.amount),
          currency,
        },
        checkoutUrl: providerData.checkout_url,
      };
    } catch {
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: {
          status: 'REJECTED',
        },
      });

      throw new ServiceUnavailableException(
        'No fue posible iniciar el pago con MockPay. Intenta nuevamente.',
      );
    }
  }

  // Reconciliar un pago existente directamente con MockPay.
  async reconcileMockPayPayment(paymentId: string) {
    const apiUrl =
      this.configService.get<string>('MOCKPAY_API_URL') ??
      'https://api-mock-payment.funvaltech.cloud';

    const publicKey =
      this.configService.get<string>('MOCKPAY_PUBLIC_KEY');

    const currency =
      this.configService.get<string>('MOCKPAY_CURRENCY') ??
      'MXN';

    if (!publicKey) {
      throw new InternalServerErrorException(
        'La clave pública de MockPay no está configurada.',
      );
    }

    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      select: {
        id: true,
        amount: true,
        method: true,
        status: true,
        reference: true,
      },
    });

    if (!payment) {
      throw new NotFoundException(
        'No se encontró el pago indicado en SGAF.',
      );
    }

    if (payment.method !== 'ONLINE' || !payment.reference) {
      throw new ConflictException(
        'El pago no corresponde a una transacción de MockPay.',
      );
    }

    if (payment.status !== 'PENDING') {
      return {
        message:
          'El pago ya no está pendiente de reconciliación.',
        duplicate: true,
        payment: {
          id: payment.id,
          status: payment.status,
        },
      };
    }

    let providerPayment: MockPayTransactionResponse;

    try {
      const response = await fetch(
        `${apiUrl.replace(/\/+$/, '')}/api/v1/payments/${encodeURIComponent(payment.reference)}`,
        {
          method: 'GET',
          headers: {
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(15000),
        },
      );

      if (!response.ok) {
        throw new Error('No fue posible consultar la transacción.');
      }

      providerPayment =
        (await response.json()) as MockPayTransactionResponse;
    } catch {
      throw new ServiceUnavailableException(
        'No fue posible consultar la transacción con MockPay.',
      );
    }

    // Verificar que la transacción pertenece a este comercio y pago.
    if (
      providerPayment.id !== payment.reference ||
      providerPayment.merchantPublicKey !== publicKey ||
      providerPayment.metadata?.order_id !== payment.id ||
      providerPayment.currency !== currency ||
      Number(providerPayment.amount) !== Number(payment.amount)
    ) {
      throw new ConflictException(
        'La transacción de MockPay no coincide con el pago registrado en SGAF.',
      );
    }

    if (providerPayment.status === 'PENDING') {
      return {
        message: 'MockPay todavía reporta el pago como pendiente.',
        payment: {
          id: payment.id,
          status: 'PENDING',
        },
      };
    }

    if (
      providerPayment.status !== 'SUCCEEDED' &&
      providerPayment.status !== 'FAILED'
    ) {
      throw new ConflictException(
        'MockPay devolvió un estado de transacción no reconocido.',
      );
    }

    return this.applyVerifiedMockPayPayment(
      payment.id,
      providerPayment.id,
      providerPayment.status,
      currency,
    );
  }

  // Aplicar únicamente resultados previamente verificados con MockPay.
  private async applyVerifiedMockPayPayment(
    paymentId: string,
    transactionId: string,
    providerStatus: 'SUCCEEDED' | 'FAILED',
    currency: string,
  ) {
    const initialPayment =
      await this.prisma.payment.findUnique({
        where: { id: paymentId },
        select: {
          id: true,
          obligationId: true,
          method: true,
          reference: true,
        },
      });

    if (!initialPayment) {
      throw new NotFoundException(
        'No se encontró el pago relacionado en SGAF.',
      );
    }

    if (
      initialPayment.method !== 'ONLINE' ||
      initialPayment.reference !== transactionId
    ) {
      throw new ConflictException(
        'El pago no corresponde a la transacción de MockPay.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      await this.lockObligation(
        tx,
        initialPayment.obligationId,
      );

      const payment = await tx.payment.findUnique({
        where: { id: paymentId },
        include: { obligation: true },
      });

      if (!payment) {
        throw new NotFoundException(
          'No se encontró el pago indicado.',
        );
      }

      // Evitar procesar dos veces el mismo pago.
      if (payment.status !== 'PENDING') {
        return {
          message: 'El pago ya había sido procesado.',
          duplicate: true,
          payment: {
            id: payment.id,
            status: payment.status,
          },
        };
      }

      if (
        payment.method !== 'ONLINE' ||
        payment.reference !== transactionId
      ) {
        throw new ConflictException(
          'El pago no corresponde a la transacción de MockPay.',
        );
      }

      if (providerStatus === 'FAILED') {
        const rejected = await tx.payment.updateMany({
          where: {
            id: payment.id,
            status: 'PENDING',
            method: 'ONLINE',
            reference: transactionId,
          },
          data: {
            status: 'REJECTED',
          },
        });

        if (rejected.count !== 1) {
          throw new ConflictException(
            'No fue posible rechazar el pago.',
          );
        }

        return {
          message: 'MockPay reportó que el pago fue rechazado.',
          payment: {
            id: payment.id,
            status: 'REJECTED',
          },
        };
      }

      if (
        !['PENDING', 'OVERDUE'].includes(
          payment.obligation.status,
        )
      ) {
        throw new ConflictException(
          'La obligación ya fue liquidada o no admite pagos.',
        );
      }

      // Aprobar el pago.
      const updatedPayment =
        await tx.payment.updateMany({
          where: {
            id: payment.id,
            status: 'PENDING',
            method: 'ONLINE',
            reference: transactionId,
          },
          data: {
            status: 'APPROVED',
            verifiedAt: new Date(),
          },
        });

      if (updatedPayment.count !== 1) {
        throw new ConflictException(
          'El pago ya fue procesado.',
        );
      }

      // Liquidar la obligación.
      const updatedObligation =
        await tx.obligation.updateMany({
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

      // Reactivar al estudiante si ya no tiene deudas vencidas.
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
        // Activar automáticamente si pagó su inscripción.
        if (payment.obligation.category === 'ENROLLMENT') {
          await tx.user.updateMany({
            where: {
              id: student.userId,
              status: 'PENDING_APPROVAL',
            },
            data: {
              status: 'ACTIVE',
            },
          });
        }

        // Reactivar cuentas suspendidas por adeudos.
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
      return {
        message:
          'Pago aprobado y obligación liquidada correctamente.',
        payment: {
          id: payment.id,
          amount: Number(payment.amount),
          currency,
          method: payment.method,
          status: 'APPROVED',
          reference: payment.reference,
        },
        obligation: {
          id: payment.obligationId,
          status: 'PAID',
        },
      };
    });
  }

  // Procesar y verificar notificaciones de MockPay.
  async processMockPayWebhook(dto: MockPayWebhookDto) {
    const apiUrl =
      this.configService.get<string>('MOCKPAY_API_URL') ??
      'https://api-mock-payment.funvaltech.cloud';

    const publicKey =
      this.configService.get<string>('MOCKPAY_PUBLIC_KEY');

    const currency =
      this.configService.get<string>('MOCKPAY_CURRENCY') ??
      'MXN';

    if (!publicKey) {
      throw new InternalServerErrorException(
        'La clave pública de MockPay no está configurada.',
      );
    }

    if (
      !dto.id ||
      !dto.metadata?.order_id ||
      !['SUCCEEDED', 'FAILED'].includes(dto.status)
    ) {
      throw new BadRequestException(
        'La notificación de MockPay tiene datos incompletos o inválidos.',
      );
    }

    // Consultar la transacción directamente con MockPay.
    let providerPayment: MockPayTransactionResponse;

    try {
      const response = await fetch(
        `${apiUrl.replace(/\/+$/, '')}/api/v1/payments/${encodeURIComponent(dto.id)}`,
        {
          method: 'GET',
          headers: {
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(15000),
        },
      );

      if (!response.ok) {
        throw new Error('No fue posible consultar la transacción.');
      }

      providerPayment =
        (await response.json()) as MockPayTransactionResponse;
    } catch {
      throw new ServiceUnavailableException(
        'No fue posible verificar la transacción con MockPay.',
      );
    }

    // Verificar que la respuesta corresponde a la notificación.
    if (
      providerPayment.id !== dto.id ||
      providerPayment.status !== dto.status ||
      providerPayment.merchantPublicKey !== publicKey ||
      providerPayment.metadata?.order_id !== dto.metadata.order_id ||
      providerPayment.currency !== currency ||
      dto.currency !== providerPayment.currency ||
      Number(providerPayment.amount) !== Number(dto.amount)
    ) {
      throw new BadRequestException(
        'Los datos de la transacción no coinciden con MockPay.',
      );
    }

    if (
      dto.event !== 'payment.succeeded' &&
      dto.event !== 'payment.failed'
    ) {
      throw new BadRequestException(
        'Evento de MockPay no reconocido.',
      );
    }

    if (
      (dto.event === 'payment.succeeded' &&
        dto.status !== 'SUCCEEDED') ||
      (dto.event === 'payment.failed' &&
        dto.status !== 'FAILED')
    ) {
      throw new BadRequestException(
        'El evento y el estado de la transacción no coinciden.',
      );
    }

    return this.applyVerifiedMockPayPayment(
  dto.metadata.order_id,
  dto.id,
  dto.status as 'SUCCEEDED' | 'FAILED',
  currency,
);

  }

  // Registro de pagos manuales en efectivo o transferencia.
  async createManualPayment(
    dto: CreateManualPaymentDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const initialObligation =
        await tx.obligation.findUnique({
          where: {
            id: dto.obligationId,
          },
        });

      if (!initialObligation) {
        throw new NotFoundException(
          'No se encontró la obligación indicada.',
        );
      }

      await this.lockObligation(
        tx,
        initialObligation.id,
      );

      const obligation =
        await tx.obligation.findUnique({
          where: {
            id: initialObligation.id,
          },
        });

      if (!obligation) {
        throw new NotFoundException(
          'No se encontró la obligación indicada.',
        );
      }

      if (
        !['PENDING', 'OVERDUE'].includes(
          obligation.status,
        )
      ) {
        throw new ConflictException(
          'La obligación no admite nuevos pagos.',
        );
      }

      const existingPayment =
        await tx.payment.findFirst({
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
        message:
          'Pago manual registrado y pendiente de verificación.',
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

  // Verificación exclusiva de pagos manuales.
  async verifyPayment(
    paymentId: string,
    verifierId: string,
    dto: VerifyPaymentDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const initialPayment =
        await tx.payment.findUnique({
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

      await this.lockObligation(
        tx,
        initialPayment.obligationId,
      );

      const payment =
        await tx.payment.findUnique({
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

      if (payment.method === 'ONLINE') {
        throw new ConflictException(
          'Los pagos en línea deben verificarse directamente con MockPay.',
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

      const updatedPayment =
        await tx.payment.updateMany({
          where: {
            id: paymentId,
            status: 'PENDING',
            method: {
              in: ['CASH', 'BANK_TRANSFER'],
            },
          },
          data: {
            status: dto.status,
            verifiedById: verifierId,
            verifiedAt: new Date(),
          },
        });

      if (updatedPayment.count !== 1) {
        throw new ConflictException(
          'El pago ya fue procesado o no admite verificación manual.',
        );
      }

      if (dto.status === 'APPROVED') {
        const updatedObligation =
          await tx.obligation.updateMany({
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

        const student =
          await tx.student.findUnique({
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

      const result =
        await tx.payment.findUnique({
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

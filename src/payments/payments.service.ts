
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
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

interface CheckoutRequester {
  id: string;
  role: string;
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Bloquea una obligación durante la transacción actual.
   *
   * Usa pg_advisory_xact_lock con hashtextextended y un salt específico
   * (824731907) que es EXCLUSIVO del módulo de pagos.
   *
   * ¿Por qué "MATERIALIZED"?
   * Fuerza que la consulta del lock se ejecute.
   *
   * @param tx Cliente de transacción
   * @param obligationId ID de la obligación a bloquear
   */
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

  /**
   * Activa o reactiva al usuario del estudiante si cumple las condiciones.
   *
   * Se llama DESPUÉS de aprobar un pago.
   *
   * Verifica:
   * 1. Que el estudiante NO tenga OTRAS obligaciones OVERDUE.
   * 2. Que el estado permita la activación:
   *    - PENDING_APPROVAL + ENROLLMENT
   *    - SUSPENDED_FOR_DEBT
   *
   * Usa updateMany como mecanismo de optimistic locking.
   *
   * @returns 'ACTIVE' si se activó, null si no se cumplían las condiciones
   */
  private async activateStudentIfEligible(
    tx: Prisma.TransactionClient,
    studentId: string,
    obligationCategory: 'ENROLLMENT' | 'MONTHLY' | 'OTHER',
  ): Promise<'ACTIVE' | null> {
    const student = await tx.student.findUnique({
      where: {
        id: studentId,
      },
      select: {
        userId: true,
        user: {
          select: {
            status: true,
          },
        },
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

    if (!student || student.obligations.length > 0) {
      return null;
    }

    const shouldActivateFromEnrollment =
      obligationCategory === 'ENROLLMENT' &&
      student.user.status === 'PENDING_APPROVAL';

    const shouldReactivateFromDebt =
      student.user.status === 'SUSPENDED_FOR_DEBT';

    if (
      !shouldActivateFromEnrollment &&
      !shouldReactivateFromDebt
    ) {
      return null;
    }

    const updated = await tx.user.updateMany({
      where: {
        id: student.userId,
        status: student.user.status,
      },
      data: {
        status: 'ACTIVE',
      },
    });

    return updated.count === 1 ? 'ACTIVE' : null;
  }

  /**
   * Crea un checkout de inscripción mediante MockPay.
   *
   * FLUJO:
   * 1. Verifica que la obligación exista.
   * 2. Por defecto, solo permite obligaciones ENROLLMENT.
   * 3. Verifica que esté PENDING u OVERDUE.
   * 4. Comprueba que no exista otro pago PENDING.
   * 5. Crea un Payment en la BD.
   * 6. Llama a la API de MockPay.
   * 7. Guarda la referencia y la URL del checkout.
   *
   * El parámetro allowAnyCategory permite reutilizar este proceso
   * para obligaciones financieras de cualquier categoría.
   *
   * El parámetro requester permite comprobar que un estudiante
   * solamente genere checkouts para sus propias obligaciones.
   *
   * @param obligationId ID de la obligación a pagar
   * @param allowAnyCategory Permite categorías ENROLLMENT, MONTHLY y OTHER
   * @param requester Usuario autenticado que solicita el checkout
   */
  async createMockPayCheckout(
    obligationId: string,
    allowAnyCategory = false,
    requester?: CheckoutRequester,
  ) {
    // === LECTURA DE CONFIGURACIÓN ===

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

    // === FASE 1: VALIDAR Y CREAR EL PAGO EN LA BD ===

    const payment = await this.prisma.$transaction(
      async (tx) => {
        const initialObligation =
          await tx.obligation.findUnique({
            where: { id: obligationId },
          });

        if (!initialObligation) {
          throw new NotFoundException(
            'No se encontró la obligación financiera.',
          );
        }

        await this.lockObligation(
          tx,
          initialObligation.id,
        );

        const obligation =
          await tx.obligation.findUnique({
            where: { id: obligationId },
            include: {
              student: {
                select: {
                  userId: true,
                },
              },
            },
          });

        if (!obligation) {
          throw new NotFoundException(
            'No se encontró la obligación financiera.',
          );
        }

        // Un estudiante solamente puede pagar sus propias obligaciones.
        if (
          requester?.role === 'STUDENT' &&
          obligation.student.userId !== requester.id
        ) {
          throw new ForbiddenException(
            'No puedes generar un checkout para una obligación que no te pertenece.',
          );
        }

        // El checkout de registro solo permite ENROLLMENT.
        // El checkout de obligaciones existentes permite cualquier categoría.
        if (
          !allowAnyCategory &&
          obligation.category !== 'ENROLLMENT'
        ) {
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

    // === FASE 2: LLAMAR A LA API DE MOCKPAY ===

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
            checkoutUrl: checkoutUrl.toString(),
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
        message: allowAnyCategory
          ? 'Checkout de obligación financiera creado correctamente.'
          : 'Checkout de inscripción creado correctamente.',
        payment: {
          ...updatedPayment,
          amount: Number(updatedPayment.amount),
          currency,
        },
        checkoutUrl: checkoutUrl.toString(),
      };
    } catch {
      // Si MockPay falla, el pago creado queda REJECTED
      // para permitir un nuevo intento posteriormente.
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

  /**
   * Crea un checkout para una obligación financiera existente.
   *
   * Permite pagar obligaciones de cualquier categoría:
   * - ENROLLMENT
   * - MONTHLY
   * - OTHER
   *
   * ADMIN y RECEPTIONIST pueden generar checkouts de cualquier estudiante.
   * STUDENT solamente puede generar checkouts de sus propias obligaciones.
   */
  async createObligationMockPayCheckout(
    obligationId: string,
    requester: CheckoutRequester,
  ) {
    return this.createMockPayCheckout(
      obligationId,
      true,
      requester,
    );
  }

  /**
   * Obtiene o genera automáticamente un checkout para una obligación vencida.
   *
   * Se utiliza desde AuthService cuando un estudiante suspendido
   * intenta iniciar sesión.
   *
   * No es un endpoint HTTP y no requiere JWT.
   *
   * Comportamiento:
   * 1. Comprueba que la obligación exista y esté OVERDUE.
   * 2. Busca un pago PENDING existente.
   * 3. Si tiene un checkout ONLINE con URL, reutiliza la URL.
   * 4. Si no existe pago pendiente, genera un checkout con MockPay.
   * 5. Si otra solicitud creó el pago mientras tanto, lo consulta.
   */
  async getOrCreateOverdueCheckout(
    obligationId: string,
  ): Promise<string | null> {
    const obligation = await this.prisma.obligation.findUnique({
      where: {
        id: obligationId,
      },
      select: {
        id: true,
        status: true,
      },
    });

    if (!obligation || obligation.status !== 'OVERDUE') {
      return null;
    }

    // Buscar un pago pendiente existente.
    const existingPayment = await this.prisma.payment.findFirst({
      where: {
        obligationId,
        status: 'PENDING',
      },
      orderBy: {
        createdAt: 'desc',
      },
      select: {
        method: true,
        checkoutUrl: true,
      },
    });

    // Si existe un pago pendiente, no crear otro.
    if (existingPayment) {
      return existingPayment.method === 'ONLINE'
        ? existingPayment.checkoutUrl
        : null;
    }

    try {
      // Crear automáticamente el checkout utilizando
      // la integración existente con MockPay.
      const result = await this.createMockPayCheckout(
        obligationId,
        true,
      );

      return result.checkoutUrl;
    } catch (error) {
      // Si otra solicitud creó un pago al mismo tiempo,
      // createMockPayCheckout puede devolver ConflictException.
      if (!(error instanceof ConflictException)) {
        throw error;
      }

      // Volver a consultar el pago que pudo crear el otro proceso.
      const payment = await this.prisma.payment.findFirst({
        where: {
          obligationId,
          status: 'PENDING',
          method: 'ONLINE',
        },
        orderBy: {
          createdAt: 'desc',
        },
        select: {
          checkoutUrl: true,
        },
      });

      return payment?.checkoutUrl ?? null;
    }
  }

  /**
   * Consulta las obligaciones financieras del estudiante autenticado.
   *
   * Obtiene el perfil Student mediante el ID del usuario del JWT.
   *
   * Devuelve:
   * - Obligaciones financieras.
   * - Estado e importe de cada obligación.
   * - Historial de pagos.
   * - URL de MockPay para continuar pagos ONLINE pendientes.
   */
  async getMyObligations(userId: string) {
    const student = await this.prisma.student.findUnique({
      where: {
        userId,
      },
      select: {
        id: true,
        enrollmentCode: true,
        obligations: {
          orderBy: {
            createdAt: 'desc',
          },
          select: {
            id: true,
            category: true,
            description: true,
            amount: true,
            dueDate: true,
            billingPeriod: true,
            status: true,
            createdAt: true,
            payments: {
              orderBy: {
                createdAt: 'desc',
              },
              select: {
                id: true,
                amount: true,
                method: true,
                status: true,
                reference: true,
                checkoutUrl: true,
                createdAt: true,
                verifiedAt: true,
              },
            },
          },
        },
      },
    });

    if (!student) {
      throw new NotFoundException(
        'No se encontró el perfil de estudiante del usuario autenticado.',
      );
    }

    return {
      message: 'Estado de cuenta consultado correctamente.',
      student: {
        id: student.id,
        enrollmentCode: student.enrollmentCode,
      },
      obligations: student.obligations.map((obligation) => ({
        ...obligation,
        amount: Number(obligation.amount),

        payments: obligation.payments.map((payment) => ({
          ...payment,
          amount: Number(payment.amount),

          checkoutUrl:
            payment.method === 'ONLINE' &&
            payment.status === 'PENDING'
              ? payment.checkoutUrl
              : null,
        })),
      })),
    };
  }

  /**
   * Reconciliar un pago existente directamente con MockPay.
   *
   * Consulta a MockPay el estado real de una transacción
   * y actualiza la BD según lo que la pasarela reporte.
   */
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
        throw new Error(
          'No fue posible consultar la transacción.',
        );
      }

      providerPayment =
        (await response.json()) as MockPayTransactionResponse;
    } catch {
      throw new ServiceUnavailableException(
        'No fue posible consultar la transacción con MockPay.',
      );
    }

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
        message:
          'MockPay todavía reporta el pago como pendiente.',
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

  /**
   * Aplicar únicamente resultados previamente verificados con MockPay.
   *
   * Si SUCCEEDED:
   * - Payment → APPROVED
   * - Obligation → PAID
   * - Activar estudiante si cumple las condiciones
   *
   * Si FAILED:
   * - Payment → REJECTED
   */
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
          message:
            'MockPay reportó que el pago fue rechazado.',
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

      const studentStatus =
        await this.activateStudentIfEligible(
          tx,
          payment.obligation.studentId,
          payment.obligation.category,
        );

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
        student: {
          id: payment.obligation.studentId,
          ...(studentStatus ? { status: studentStatus } : {}),
        },
      };
    });
  }

  /**
   * Procesar y verificar notificaciones (webhooks) de MockPay.
   *
   * No se confía ciegamente en el webhook:
   * se consulta directamente a MockPay y se comparan los datos.
   */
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
        throw new Error(
          'No fue posible consultar la transacción.',
        );
      }

      providerPayment =
        (await response.json()) as MockPayTransactionResponse;
    } catch (error) {
      const detail =
        error instanceof Error ? error.message : String(error);

      console.error(
        `[MockPay] Error verificando transacción: ${detail}`,
      );

      throw new ServiceUnavailableException(
        'No fue posible verificar la transacción con MockPay.',
      );
    }

    if (
      providerPayment.id !== dto.id ||
      providerPayment.status !== dto.status ||
      providerPayment.merchantPublicKey !== publicKey ||
      providerPayment.metadata?.order_id !==
        dto.metadata.order_id ||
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

  /**
   * Registro de pagos manuales en efectivo o transferencia.
   *
   * El monto NO se envía por el DTO:
   * se toma directamente de la obligación.
   */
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
          'Ya existe un pago pendiente para esta obligación.',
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

  /**
   * Verificación exclusiva de pagos manuales.
   *
   * Aprueba o rechaza un pago manual (CASH o BANK_TRANSFER).
   */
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

      let studentStatus: 'ACTIVE' | null = null;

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

        studentStatus =
          await this.activateStudentIfEligible(
            tx,
            payment.obligation.studentId,
            payment.obligation.category,
          );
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
        student: {
          id: payment.obligation.studentId,
          ...(studentStatus ? { status: studentStatus } : {}),
        },
      };
    });
  }
}

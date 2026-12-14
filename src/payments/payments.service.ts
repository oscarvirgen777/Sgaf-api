// Excepciones de NestJS para manejar errores de negocio:
// - BadRequestException:             400 → datos inválidos o incoherentes en el payload
// - ConflictException:               409 → conflicto de estado (ya procesado, no coincide, etc.)
// - Injectable:                      decorador que marca la clase como proveedor inyectable por NestJS
// - InternalServerErrorException:    500 → error interno (configuración faltante, etc.)
// - NotFoundException:               404 → el recurso solicitado no existe en la BD
// - ServiceUnavailableException:     503 → un servicio externo (MockPay) no está disponible
import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
// ConfigService: servicio de @nestjs/config que permite leer variables de entorno
// de forma tipada. Se usa aquí para obtener las credenciales de MockPay
// (URL de API, clave secreta, clave pública, moneda).
import { ConfigService } from '@nestjs/config';
// Prisma: se importa el namespace para acceder a:
// - Prisma.TransactionClient: tipo del cliente de transacción (se usa en lockObligation)
import { Prisma } from '../generated/prisma/client';
// Servicio de Prisma: wrapper del PrismaClient inyectable en todo el proyecto
import { PrismaService } from '../prisma/prisma.service';

// DTOs de validación:
// - CreateManualPaymentDto: para registrar pagos en efectivo/transferencia
// - VerifyPaymentDto: para aprobar/rechazar un pago manual
// - MockPayWebhookDto: para validar el payload de los webhooks de la pasarela
import { CreateManualPaymentDto } from './dto/create-manual-payment.dto';
import { VerifyPaymentDto } from './dto/verify-payment.dto';
import { MockPayWebhookDto } from './dto/mockpay-webhook.dto';

// Interface que describe la respuesta que MockPay retorna al CREAR una transacción.
// Se define localmente porque solo se usa en createMockPayCheckout.
interface MockPayCreateResponse {
  // ID de la transacción en MockPay (se guarda en Payment.reference)
  id_transaccion: string;
  // URL donde el estudiante completará el pago (se le redirige)
  checkout_url: string;
}

// Interface que describe la respuesta que MockPay retorna al CONSULTAR una transacción.
// Se usa en reconcileMockPayPayment y processMockPayWebhook para verificar
// que los datos de la pasarela coinciden con lo registrado en la BD.
interface MockPayTransactionResponse {
  // ID de la transacción (debe coincidir con Payment.reference)
  id: string;
  // Monto de la transacción (puede venir como number o string según la pasarela)
  amount: number | string;
  // Moneda (debe coincidir con MOCKPAY_CURRENCY, ej. "MXN")
  currency: string;
  // Estado de la transacción en la pasarela
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED';
  // Metadatos que se enviaron al crear la transacción (order_id = Payment.id)
  metadata: {
    order_id?: string;
  };
  // Clave pública del merchant (se usa para verificar que la respuesta
  // viene realmente de MockPay y no de un atacante que intercepta la API)
  merchantPublicKey: string;
}

// Servicio con la lógica de negocio de pagos.
//
// Gestiona cinco flujos principales:
// 1. createMockPayCheckout:    crea un checkout en la pasarela para pago de inscripción
// 2. reconcileMockPayPayment:  consulta directamente a MockPay para sincronizar un pago
// 3. processMockPayWebhook:    procesa la notificación (webhook) que MockPay envía tras un pago
// 4. createManualPayment:      registra un pago en efectivo o transferencia
// 5. verifyPayment:            aprueba o rechaza un pago manual
//
// Patrones de seguridad utilizados:
// - Advisory locks: impiden que dos operaciones modifiquen la misma obligación simultáneamente
// - Optimistic locking (updateMany con condición): evita condiciones de carrera
// - Verificación contra la pasarela: los webhooks NO se confían ciegamente;
//   se consulta a MockPay para confirmar que la transacción realmente existe
// - Validación de URL: el checkout_url debe ser HTTPS (previene redirecciones a sitios maliciosos)
// - Idempotencia: si un webhook o reconciliación se procesa dos veces, no se duplica el efecto
@Injectable()
export class PaymentsService {
  constructor(
    // Prisma para consultar y modificar la BD
    private readonly prisma: PrismaService,
    // ConfigService para leer las credenciales de MockPay desde .env
    private readonly configService: ConfigService,
  ) {}

  /**
   * Bloquea una obligación durante la transacción actual.
   *
   * Usa pg_advisory_xact_lock con hashtextextended y un salt específico
   * (824731907) que es EXCLUSIVO del módulo de pagos. Esto significa que:
   * - Dos operaciones de pago sobre la MISMA obligación no se ejecutan en paralelo
   * - No colisiona con los locks de otros módulos:
   *   - 824731905: processOverdueObligations (crons de finanzas)
   *   - 824731906: generateMonthlyObligations (crons de finanzas)
   *   - 824731907: lockObligation (pagos) ← ESTE
   *   - 824731908: lockEnrollmentResource (inscripciones)
   *   - 824731909: lockResource (grupos y horarios)
   *
   * ¿Por qué "MATERIALIZED"?
   * Sin MATERIALIZED, el optimizador de PostgreSQL podría reordenar o eliminar
   * la CTE si no se usa su resultado. MATERIALIZED fuerza que la CTE se evalúe
   * como una tabla temporal real, garantizando que el lock se ejecute.
   *
   * @param tx           Cliente de transacción (no el prisma global)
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
    // El lock se libera automáticamente al terminar la transacción (COMMIT o ROLLBACK)
  }

  /**
   * Activa o reactiva al usuario del estudiante si cumple las condiciones.
   *
   * Se llama DESPUÉS de aprobar un pago (obligación → PAID). Verifica:
   * 1. Que el estudiante NO tenga OTRAS obligaciones en estado OVERDUE
   * 2. Que el estado actual del usuario sea uno que permita la activación:
   *    - PENDING_APPROVAL + categoría ENROLLMENT → el estudiante pagó su
   *      inscripción, se le activa (equivalente a "aprobado por pago")
   *    - SUSPENDED_FOR_DEBT → el estudiante pagó su deuda, se le reactiva
   *
   * Usa updateMany con la condición "status: student.user.status" como
   * mecanismo de optimistic locking: si otro proceso ya cambió el estado
   * entre la lectura y la actualización, count = 0 y no se modifica.
   *
   * @returns 'ACTIVE' si se activó, null si no se cumplían las condiciones
   */
  private async activateStudentIfEligible(
    tx: Prisma.TransactionClient,
    studentId: string,
    obligationCategory: 'ENROLLMENT' | 'MONTHLY' | 'OTHER',
  ): Promise<'ACTIVE' | null> {
    // Busca el estudiante con su estado de cuenta y sus obligaciones vencidas
    const student = await tx.student.findUnique({
      where: {
        id: studentId,
      },
      select: {
        userId: true,  // Para actualizar el User
        user: {
          select: {
            status: true,  // Estado actual de la cuenta
          },
        },
        // Si tiene OTRA obligación vencida, NO se activa (aún debe más)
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

    // Si no existe el estudiante o aún tiene deudas vencidas, no se activa
    if (!student || student.obligations.length > 0) {
      return null;
    }

    // ¿Se debe activar porque pagó la inscripción?
    // Solo aplica si la obligación pagada es de categoría ENROLLMENT
    // y el usuario está en PENDING_APPROVAL (se registró pero aún no se aprobó)
    const shouldActivateFromEnrollment =
      obligationCategory === 'ENROLLMENT' &&
      student.user.status === 'PENDING_APPROVAL';

    // ¿Se debe reactivar porque pagó su deuda?
    // Aplica si el usuario está suspendido por deuda (SUSPENDED_FOR_DEBT)
    // y ya no tiene obligaciones vencidas
    const shouldReactivateFromDebt =
      student.user.status === 'SUSPENDED_FOR_DEBT';

    // Si no aplica ninguno de los dos casos, no se modifica nada
    if (
      !shouldActivateFromEnrollment &&
      !shouldReactivateFromDebt
    ) {
      return null;
    }

    // Optimistic locking: solo actualiza si el status sigue siendo el mismo
    // que se leyó. Si otro proceso lo cambió entre la lectura y aquí,
    // count = 0 y no se modifica (evita sobrescribir un cambio concurrente).
    const updated = await tx.user.updateMany({
      where: {
        id: student.userId,
        status: student.user.status,  // Condición: debe seguir en el mismo estado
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
   * FLUJO COMPLETO:
   * 1. Verifica que la obligación exista, sea de categoría ENROLLMENT
   *    y esté en estado PENDING u OVERDUE
   * 2. Verifica que no exista otro pago PENDING para esa obligación
   * 3. Crea un Payment en la BD con status PENDING y method ONLINE
   * 4. Llama a la API de MockPay para crear la transacción
   * 5. Si MockPay responde correctamente, guarda la referencia (id_transaccion)
   *    y retorna la URL del checkout para redirigir al estudiante
   * 6. Si MockPay falla, marca el Payment como REJECTED y responde 503
   *
   * @param obligationId ID de la obligación de inscripción a pagar
   */
  async createMockPayCheckout(obligationId: string) {
    // === LECTURA DE CONFIGURACIÓN ===
    //
    // MOCKPAY_API_URL: URL base de la API de MockPay.
    // Se usa ?? (nullish coalescing) para tener un default en desarrollo,
    // pero en producción SIEMPRE debe estar configurada en .env.
    const apiUrl =
      this.configService.get<string>('MOCKPAY_API_URL') ??
      'https://api-mock-payment.funvaltech.cloud';

    // MOCKPAY_SECRET_KEY: clave secreta para autenticarse con la API de MockPay.
    // Se envía en el header "Authorization: Bearer <key>" en cada petición.
    // Si no está configurada, la app no puede crear checkouts.
    const secretKey =
      this.configService.get<string>('MOCKPAY_SECRET_KEY');

    // MOCKPAY_CURRENCY: moneda en la que se procesan los pagos (default: MXN)
    const currency =
      this.configService.get<string>('MOCKPAY_CURRENCY') ??
      'MXN';

    // Validación fail-fast: sin clave secreta no se puede hablar con MockPay
    if (!secretKey) {
      throw new InternalServerErrorException(
        'La integración de MockPay no está configurada.',
      );
    }

    // === FASE 1: VALIDAR Y CREAR EL PAGO EN LA BD ===
    //
    // Se usa una transacción para garantizar atomicidad:
    // o se valida todo y se crea el Payment, o se aborta todo.
    const payment = await this.prisma.$transaction(
      async (tx) => {
        // Primera lectura: verificar que la obligación exista (antes del lock)
        const initialObligation =
          await tx.obligation.findUnique({
            where: { id: obligationId },
          });

        if (!initialObligation) {
          throw new NotFoundException(
            'No se encontró la obligación de inscripción.',
          );
        }

        // Adquiere el lock de la obligación para prevenir operaciones simultáneas
        await this.lockObligation(
          tx,
          initialObligation.id,
        );

        // Segunda lectura (después del lock): re-lee la obligación para
        // trabajar con datos actualizados. Entre la primera lectura y el lock,
        // otra transacción podría haber modificado la obligación.
        const obligation =
          await tx.obligation.findUnique({
            where: { id: obligationId },
          });

        if (!obligation) {
          throw new NotFoundException(
            'No se encontró la obligación de inscripción.',
          );
        }

        // Solo se permite pagar obligaciones de categoría ENROLLMENT
        // (las MONTHLY y OTHER se pagan por otros flujos)
        if (obligation.category !== 'ENROLLMENT') {
          throw new ConflictException(
            'Esta obligación no corresponde a una inscripción.',
          );
        }

        // La obligación debe estar en PENDING (aún no vence) o OVERDUE (ya venció
        // pero aún se puede pagar). Si está PAID, no tiene sentido crear otro pago.
        if (
          !['PENDING', 'OVERDUE'].includes(
            obligation.status,
          )
        ) {
          throw new ConflictException(
            'La obligación no admite nuevos pagos.',
          );
        }

        // Verifica que no exista OTRO pago PENDING para la misma obligación.
        // Esto impide que el estudiante cree dos checkouts simultáneos
        // para la misma deuda (lo que causaría un doble cobro).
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

        // Crea el Payment en la BD con:
        // - amount: el monto de la obligación (no se envía por el DTO)
        // - method: 'ONLINE' (se procesa por la pasarela)
        // - status: 'PENDING' (espera el resultado de MockPay)
        // - reference: null por ahora (se llena con id_transaccion después)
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
      // Llamada HTTP a la API de MockPay para crear la transacción.
      //
      // apiUrl.replace(/\/+$/, ''): elimina barras finales de la URL
      // para evitar "https://api.example.com//api/v1/payments" (doble barra)
      const response = await fetch(
        `${apiUrl.replace(/\/+$/, '')}/api/v1/payments`,
        {
          method: 'POST',
          headers: {
            // Autenticación con la clave secreta (Bearer token)
            Authorization: `Bearer ${secretKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            // Monto a cobrar (se convierte a number porque Prisma devuelve Decimal)
            amount: Number(payment.amount),
            // Moneda (ej. "MXN")
            currency,
            // Metadatos: se envía el ID del Payment como "order_id" para que
            // MockPay lo devuelva en el webhook y se pueda correlacionar
            // la notificación con el Payment en la BD.
            metadata: {
              order_id: payment.id,
            },
          }),
          // Timeout de 15 segundos: si MockPay tarda más, se aborta la petición.
          // Previene que el servidor se quede "colgado" esperando una respuesta.
          signal: AbortSignal.timeout(15000),
        },
      );

      // Si MockPay responde con un código HTTP de error (4xx, 5xx), se falla
      if (!response.ok) {
        throw new Error('MockPay rechazó la solicitud.');
      }

      // Parsea la respuesta JSON y la tipa como MockPayCreateResponse
      const providerData =
        (await response.json()) as MockPayCreateResponse;

      // Validación estricta de la respuesta:
      // - id_transaccion debe ser un string no vacío (se guarda en Payment.reference)
      // - checkout_url debe ser un string (se usa para redirigir al estudiante)
      if (
        typeof providerData.id_transaccion !== 'string' ||
        !providerData.id_transaccion ||
        typeof providerData.checkout_url !== 'string'
      ) {
        throw new Error('Respuesta inválida de MockPay.');
      }

      // === VERIFICACIÓN DE SEGURIDAD DE LA URL ===
      //
      // Se verifica que el checkout_url use HTTPS. Esto previene:
      // - Un atacante que modifique la API de MockPay para redirigir
      //   al estudiante a un sitio falso (phishing)
      // - Un error de configuración que devuelva una URL HTTP (insegura)
      //
      // new URL() parsea la URL y permite inspeccionar sus componentes.
      // Si la URL es inválida, lanza una excepción (se captura en el catch).
      const checkoutUrl = new URL(
        providerData.checkout_url,
      );

      if (checkoutUrl.protocol !== 'https:') {
        throw new Error('URL de checkout no segura.');
      }

      // === GUARDAR LA REFERENCIA EN LA BD ===
      //
      // Se actualiza el Payment con la referencia de MockPay (id_transaccion).
      // Esta referencia se usa después para:
      // - Reconciliar el pago (consultar a MockPay con este ID)
      // - Verificar webhooks (comparar el ID del webhook con este reference)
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

      // Respuesta al frontend con la URL del checkout.
      // El frontend redirigirá al estudiante a esa URL para que
      // complete el pago en la pasarela.
      return {
        message:
          'Checkout de inscripción creado correctamente.',
        payment: {
          ...updatedPayment,
          amount: Number(updatedPayment.amount),  // Decimal → number
          currency,
        },
        checkoutUrl: providerData.checkout_url,
      };
    } catch {
      // === MANEJO DE ERROR: MOCKPAY FALLÓ ===
      //
      // Si la llamada a MockPay falló (timeout, error de red, respuesta
      // inválida, etc.), se marca el Payment como REJECTED en la BD.
      //
      // ¿Por qué REJECTED y no eliminarlo?
      // - Deja un rastro en la BD (auditoría: se intentó un pago y falló)
      // - El estudiante puede intentar de nuevo (se creará un nuevo Payment)
      // - Si se eliminara, no habría evidencia del intento fallido
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: {
          status: 'REJECTED',
        },
      });

      // Se responde 503 (Service Unavailable) porque el problema
      // NO es del usuario (no envió datos inválidos) sino del servicio
      // externo (MockPay). El usuario puede reintentar más tarde.
      throw new ServiceUnavailableException(
        'No fue posible iniciar el pago con MockPay. Intenta nuevamente.',
      );
    }
  }

  /**
   * Reconciliar un pago existente directamente con MockPay.
   *
   * "Reconciliar" = consultar a MockPay el estado real de una transacción
   * y actualizar la BD según lo que la pasarela reporte.
   *
   * ¿Cuándo se usa?
   * - El webhook de MockPay no llegó (falló la notificación)
   * - El admin sospecha que hay una discrepancia entre la BD y la pasarela
   * - Se quiere forzar una sincronización manual
   *
   * Es una operación de SOLO LECTURA hacia MockPay (GET), pero puede
   * MODIFICAR la BD (si la transacción ya está SUCCEEDED o FAILED).
   *
   * @param paymentId ID del Payment en la BD (no el ID de MockPay)
   */
  async reconcileMockPayPayment(paymentId: string) {
    // === LECTURA DE CONFIGURACIÓN ===
    const apiUrl =
      this.configService.get<string>('MOCKPAY_API_URL') ??
      'https://api-mock-payment.funvaltech.cloud';

    // MOCKPAY_PUBLIC_KEY: clave pública del merchant. Se usa para verificar
    // que la respuesta de MockPay es legítima (no fue forjada por un atacante).
    // MockPay incluye "merchantPublicKey" en su respuesta; se compara con
    // esta clave para confirmar la autenticidad.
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

    // === BUSCAR EL PAGO EN LA BD ===
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      select: {
        id: true,
        amount: true,
        method: true,
        status: true,
        reference: true,  // ID de la transacción en MockPay
      },
    });

    if (!payment) {
      throw new NotFoundException(
        'No se encontró el pago indicado en SGAF.',
      );
    }

    // Solo se pueden reconciliar pagos ONLINE con referencia (de MockPay).
    // Los pagos manuales (CASH, BANK_TRANSFER) no tienen transacción en la pasarela.
    if (payment.method !== 'ONLINE' || !payment.reference) {
      throw new ConflictException(
        'El pago no corresponde a una transacción de MockPay.',
      );
    }

    // Si el pago ya no está PENDING (ya fue APPROVED o REJECTED),
    // no tiene sentido reconciliarlo. Se retorna un mensaje informativo.
    if (payment.status !== 'PENDING') {
      return {
        message:
          'El pago ya no está pendiente de reconciliación.',
        duplicate: true,  // Indica al frontend que no hizo nada nuevo
        payment: {
          id: payment.id,
          status: payment.status,
        },
      };
    }

    // === CONSULTAR A MOCKPAY ===
    let providerPayment: MockPayTransactionResponse;

    try {
      // GET a la API de MockPay para obtener el estado actual de la transacción.
      // Se usa payment.reference (que es el id_transaccion de MockPay) como ID.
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
      // Si MockPay no está disponible, se responde 503
      throw new ServiceUnavailableException(
        'No fue posible consultar la transacción con MockPay.',
      );
    }

    // === VERIFICACIÓN DE COINCIDENCIA ===
    //
    // Se comparan TODOS los datos críticos entre la BD y MockPay:
    // - id: el ID de la transacción debe coincidir (no es otra transacción)
    // - merchantPublicKey: la respuesta debe venir del merchant correcto
    // - metadata.order_id: debe coincidir con el Payment.id (correlación)
    // - currency: la moneda debe ser la misma
    // - amount: el monto debe coincidir (previene manipulación)
    //
    // Si CUALQUIER dato no coincide, se rechaza: podría ser un error
    // de datos, una transacción diferente, o un ataque.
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

    // Si MockPay aún reporta PENDING, no hay nada que hacer todavía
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

    // Si el estado no es SUCCEEDED ni FAILED, es un valor no reconocido
    // (podría ser un nuevo estado que MockPay agregó sin avisar)
    if (
      providerPayment.status !== 'SUCCEEDED' &&
      providerPayment.status !== 'FAILED'
    ) {
      throw new ConflictException(
        'MockPay devolvió un estado de transacción no reconocido.',
      );
    }

    // Si todo coincide y hay un estado terminal, se aplica el resultado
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
   * Este método es el "núcleo" de la aplicación de un pago en línea:
   * - Si SUCCEEDED: Payment → APPROVED, Obligation → PAID, activar estudiante
   * - Si FAILED: Payment → REJECTED
   *
   * Se usa desde:
   * - reconcileMockPayPayment (reconciliación manual)
   * - processMockPayWebhook (notificación automática de la pasarela)
   *
   * Ambos flujos verifican contra MockPay ANTES de llamar a este método,
   * por lo que aquí se da por hecho que los datos son legítimos.
   *
   * @param paymentId      ID del Payment en la BD
   * @param transactionId  ID de la transacción en MockPay (debe coincidir con reference)
   * @param providerStatus Estado reportado por MockPay (SUCCEEDED o FAILED)
   * @param currency       Moneda de la transacción
   */
  private async applyVerifiedMockPayPayment(
    paymentId: string,
    transactionId: string,
    providerStatus: 'SUCCEEDED' | 'FAILED',
    currency: string,
  ) {
    // === VERIFICACIÓN PREVIA (fuera de la transacción) ===
    //
    // Se hace una primera lectura para validar antes de entrar a la transacción.
    // Si algo no coincide, se falla rápido sin abrir una transacción innecesaria.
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

    // Doble verificación: el payment debe ser ONLINE y su reference
    // debe coincidir con el transactionId de MockPay
    if (
      initialPayment.method !== 'ONLINE' ||
      initialPayment.reference !== transactionId
    ) {
      throw new ConflictException(
        'El pago no corresponde a la transacción de MockPay.',
      );
    }

    // === TRANSACCIÓN: APLICAR EL RESULTADO ===
    return this.prisma.$transaction(async (tx) => {
      // Bloquea la obligación para prevenir operaciones simultáneas
      await this.lockObligation(
        tx,
        initialPayment.obligationId,
      );

      // Re-lee el payment con su obligación (después del lock)
      const payment = await tx.payment.findUnique({
        where: { id: paymentId },
        include: { obligation: true },
      });

      if (!payment) {
        throw new NotFoundException(
          'No se encontró el pago indicado.',
        );
      }

      // Idempotencia: si el pago ya no está PENDING, ya fue procesado
      // (podría ser que el webhook llegó dos veces, o se reconcilió antes)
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

      // Triple verificación dentro de la transacción (defensa en profundidad)
      if (
        payment.method !== 'ONLINE' ||
        payment.reference !== transactionId
      ) {
        throw new ConflictException(
          'El pago no corresponde a la transacción de MockPay.',
        );
      }

      // === CASO: PAGO FALLIDO (FAILED) ===
      if (providerStatus === 'FAILED') {
        // Optimistic locking: solo actualiza si sigue en PENDING,
        // es ONLINE y tiene la referencia correcta.
        // Si otro proceso ya lo modificó, count = 0 → se lanza error.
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

      // === CASO: PAGO EXITOSO (SUCCEEDED) ===

      // Verifica que la obligación aún admita pagos (no fue liquidada por otro medio)
      if (
        !['PENDING', 'OVERDUE'].includes(
          payment.obligation.status,
        )
      ) {
        throw new ConflictException(
          'La obligación ya fue liquidada o no admite pagos.',
        );
      }

      // Actualiza el Payment a APPROVED con optimistic locking.
      // verifiedAt se llena (aunque no hay "verifiedById" porque fue
      // la pasarela quien "verificó" el pago, no un usuario).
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

      // Actualiza la Obligación a PAID (con optimistic locking)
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

      // Intenta activar/reactivar al estudiante si cumple las condiciones
      const studentStatus =
        await this.activateStudentIfEligible(
          tx,
          payment.obligation.studentId,
          payment.obligation.category,
        );

      // Respuesta completa con el resultado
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
          // Solo se incluye el status si se activó/reactivó
          ...(studentStatus ? { status: studentStatus } : {}),
        },
      };
    });
  }

  /**
   * Procesar y verificar notificaciones (webhooks) de MockPay.
   *
   * FLUJO DE SEGURIDAD (no se confía ciegamente en el webhook):
   * 1. Recibe el webhook con los datos del evento
   * 2. Valida la estructura del payload (MockPayWebhookDto)
   * 3. Consulta DIRECTAMENTE a MockPay la transacción (GET)
   * 4. Compara TODOS los datos del webhook contra la respuesta de MockPay
   * 5. Verifica coherencia entre event y status
   * 6. Si todo coincide, aplica el resultado (applyVerifiedMockPayPayment)
   *
   * ¿Por qué no procesar el webhook directamente?
   * Un webhook es una petición HTTP POST que CUALQUIER UNO puede enviar
   * a tu endpoint. Sin verificación, un atacante podría:
   * - Enviar { event: 'payment.succeeded', metadata: { order_id: 'X' } }
   *   para marcar un pago como aprobado sin haberlo hecho
   * - Modificar el monto o la referencia
   *
   * Al consultar a MockPay y comparar, se garantiza que el webhook
   * es legítimo (los datos coinciden con lo que la pasarela tiene).
   *
   * @param dto Payload del webhook ya validado por MockPayWebhookDto
   */
  async processMockPayWebhook(dto: MockPayWebhookDto) {
    // === LECTURA DE CONFIGURACIÓN ===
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

    // === VALIDACIÓN ESTRUCTURAL DEL WEBHOOK ===
    //
    // Aunque el DTO ya valida los tipos, se re-verifican campos críticos:
    // - dto.id: debe existir (es el ID de la transacción en MockPay)
    // - dto.metadata.order_id: debe existir (es el Payment.id en la BD)
    // - dto.status: debe ser terminal (SUCCEEDED o FAILED)
    //
    // Si falta alguno, el webhook es inválido y se rechaza.
    if (
      !dto.id ||
      !dto.metadata?.order_id ||
      !['SUCCEEDED', 'FAILED'].includes(dto.status)
    ) {
      throw new BadRequestException(
        'La notificación de MockPay tiene datos incompletos o inválidos.',
      );
    }

    // === VERIFICACIÓN CONTRA MOCKPAY (la parte crítica) ===
    //
    // Se consulta DIRECTAMENTE a MockPay la transacción identificada por dto.id.
    // Esto es lo que hace el webhook "confiable": no se toma la palabra
    // del webhook, se confirma con la fuente de verdad (la pasarela).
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
      // Se loguea el error para debugging (en producción iría a un sistema de logs)
      const detail =
        error instanceof Error ? error.message : String(error);

      console.error(
        `[MockPay] Error verificando transacción: ${detail}`,
      );

      // Si no se pudo consultar a MockPay, se responde 503.
      // El webhook se "pierde" (MockPay lo reintentará si está configurado
      // para hacerlo). Si no reintenta, el admin puede usar
      // reconcileMockPayPayment manualmente para sincronizar.
      throw new ServiceUnavailableException(
        'No fue posible verificar la transacción con MockPay.',
      );
    }

    // === COMPARACIÓN WEBHOOK vs. RESPUESTA DE MOCKPAY ===
    //
    // Se comparan TODOS los campos críticos entre lo que dice el webhook
    // (dto) y lo que MockPay confirma en su API (providerPayment).
    //
    // Si CUALQUIER campo no coincide, el webhook es inválido (podría ser
    // forjado por un atacante o un bug en la pasarela).
    //
    // Campos comparados:
    // - providerPayment.id !== dto.id: el ID de transacción debe coincidir
    // - providerPayment.status !== dto.status: el estado debe ser el mismo
    // - providerPayment.merchantPublicKey !== publicKey: la respuesta debe
    //   venir del merchant correcto (no de otro tenant)
    // - providerPayment.metadata?.order_id !== dto.metadata.order_id: la
    //   correlación con el Payment.id debe ser consistente
    // - providerPayment.currency !== currency: la moneda debe coincidir
    //   con la configurada en el sistema
    // - dto.currency !== providerPayment.currency: la moneda del webhook
    //   debe coincidir con la de la pasarela (doble verificación)
    // - Number(providerPayment.amount) !== Number(dto.amount): el monto
    //   debe ser idéntico (previene manipulación del monto)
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

    // === VERIFICACIÓN DE COHERENCIA EVENT/STATUS ===
    //
    // El campo "event" indica QUÉ pasó (payment.succeeded / payment.failed)
    // y "status" indica EL ESTADO de la transacción (SUCCEEDED / FAILED).
    // Deben ser consistentes entre sí:
    // - event: 'payment.succeeded' → status debe ser 'SUCCEEDED'
    // - event: 'payment.failed'    → status debe ser 'FAILED'
    //
    // Si no coinciden, el webhook está corrupto o es malicioso.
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

    // === APLICAR EL RESULTADO VERIFICADO ===
    //
    // Todo pasó: el webhook es legítimo, los datos coinciden con MockPay,
    // y la coherencia event/status es correcta. Se delega en
    // applyVerifiedMockPayPayment que hace el trabajo real:
    // - Si SUCCEEDED: Payment → APPROVED, Obligation → PAID, activar estudiante
    // - Si FAILED: Payment → REJECTED
    //
    // dto.metadata.order_id es el Payment.id en la BD (se envió como
    // "order_id" al crear la transacción en MockPay)
    return this.applyVerifiedMockPayPayment(
      dto.metadata.order_id,  // Payment.id en la BD
      dto.id,                 // ID de la transacción en MockPay
      dto.status as 'SUCCEEDED' | 'FAILED',  // Estado verificado
      currency,
    );
  }

  /**
   * Registro de pagos manuales en efectivo o transferencia.
   *
   * FLUJO:
   * 1. Un RECEPTIONIST o ADMIN registra el pago en la ventanilla
   * 2. Se verifica que la obligación exista y admita pagos (PENDING/OVERDUE)
   * 3. Se verifica que no exista otro pago PENDING para esa obligación
   * 4. Se crea un Payment con status PENDING (espera verificación)
   * 5. Un admin/recepcionista lo verifica con PATCH /:id/verify
   *
   * El monto NO se envía por el DTO: se toma de la obligación.
   * Esto previene errores de digitación (el recepcionista no puede
   * registrar un pago de $500 contra una obligación de $2000).
   *
   * @param dto Body validado: { obligationId, method, reference? }
   */
  async createManualPayment(
    dto: CreateManualPaymentDto,
  ) {
    // Transacción para garantizar atomicidad:
    // o se valida todo y se crea el Payment, o se aborta todo.
    return this.prisma.$transaction(async (tx) => {
      // Primera lectura: verificar que la obligación exista (antes del lock)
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

      // Adquiere el lock de la obligación para prevenir operaciones simultáneas
      // (ej. dos recepcionistas intentando registrar un pago a la vez)
      await this.lockObligation(
        tx,
        initialObligation.id,
      );

      // Segunda lectura (después del lock): re-lee con datos actualizados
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

      // La obligación debe estar en PENDING o OVERDUE para admitir pagos.
      // Si está PAID, no tiene sentido registrar otro pago.
      if (
        !['PENDING', 'OVERDUE'].includes(
          obligation.status,
        )
      ) {
        throw new ConflictException(
          'La obligación no admite nuevos pagos.',
        );
      }

      // Verifica que no exista OTRO pago PENDING para la misma obligación.
      // Esto impide doble registro: si el recepcionista ya registró un pago
      // y aún no se verifica, no se puede registrar otro.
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

      // Crea el Payment con:
      // - amount: el monto de la OBLIGACIÓN (no el que envía el usuario)
      // - method: 'CASH' o 'BANK_TRANSFER' (según el DTO)
      // - status: 'PENDING' (espera verificación por un admin)
      // - reference: la referencia del comprobante (opcional, trim + null)
      const payment = await tx.payment.create({
        data: {
          obligationId: obligation.id,
          amount: obligation.amount,  // Siempre el monto de la obligación
          method: dto.method,
          status: 'PENDING',
          // Si no viene reference o es solo espacios, se guarda null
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

      // Respuesta con el pago creado y el estado de la obligación
      return {
        message:
          'Pago manual registrado y pendiente de verificación.',
        payment: {
          ...payment,
          amount: Number(payment.amount),  // Decimal → number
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
   * Aprueba o rechaza un pago manual (CASH o BANK_TRANSFER) que está
   * en estado PENDING.
   *
   * FLUJO SI APPROVED:
   * 1. Payment.status → APPROVED
   * 2. Payment.verifiedById → ID del verificador
   * 3. Payment.verifiedAt → ahora
   * 4. Obligation.status → PAID
   * 5. Si el estudiante no tiene más deudas vencidas → User.status → ACTIVE
   *
   * FLUJO SI REJECTED:
   * 1. Payment.status → REJECTED
   * 2. Payment.verifiedById → ID del verificador
   * 3. Payment.verifiedAt → ahora
   * 4. La obligación NO se modifica (sigue PENDING/OVERDUE)
   * 5. El estudiante puede intentar pagar de nuevo (nuevo Payment)
   *
   * @param paymentId  ID del Payment a verificar
   * @param verifierId ID del usuario que verifica (se guarda en verifiedById)
   * @param dto        Body: { status: 'APPROVED' | 'REJECTED' }
   */
  async verifyPayment(
    paymentId: string,
    verifierId: string,
    dto: VerifyPaymentDto,
  ) {
    // Transacción para garantizar atomicidad de todas las actualizaciones
    return this.prisma.$transaction(async (tx) => {
      // Primera lectura: verificar que el pago exista (antes del lock)
      const initialPayment =
        await tx.payment.findUnique({
          where: {
            id: paymentId,
          },
          select: {
            id: true,
            obligationId: true,  // Necesario para el lock
          },
        });

      if (!initialPayment) {
        throw new NotFoundException(
          'No se encontró el pago indicado.',
        );
      }

      // Bloquea la obligación para prevenir operaciones simultáneas
      // (ej. un webhook de MockPay y una verificación manual a la vez)
      await this.lockObligation(
        tx,
        initialPayment.obligationId,
      );

      // Segunda lectura (después del lock) con la obligación incluida
      const payment =
        await tx.payment.findUnique({
          where: {
            id: paymentId,
          },
          include: {
            obligation: true,  // Necesario para verificar su estado
          },
        });

      if (!payment) {
        throw new NotFoundException(
          'No se encontró el pago indicado.',
        );
      }

      // El pago debe estar en PENDING para ser verificado.
      // Si ya está APPROVED o REJECTED, ya fue procesado.
      if (payment.status !== 'PENDING') {
        throw new ConflictException(
          'Este pago ya fue verificado anteriormente.',
        );
      }

      // Los pagos ONLINE (de MockPay) NO se verifican manualmente:
      // se procesan automáticamente vía webhook o reconciliación.
      // Si alguien intenta verificar un pago ONLINE manualmente, se rechaza.
      if (payment.method === 'ONLINE') {
        throw new ConflictException(
          'Los pagos en línea deben verificarse directamente con MockPay.',
        );
      }

      // Si se va a APROBAR, la obligación debe admitir pagos.
      // (Si se va a RECHAZAR, no importa el estado de la obligación:
      //  se puede rechazar un pago aunque la obligación ya esté PAID
      //  por otro medio, simplemente se marca el intento como rechazado)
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

      // === ACTUALIZAR EL PAGO (con optimistic locking) ===
      //
      // updateMany con múltiples condiciones:
      // - id: el pago correcto
      // - status: 'PENDING' (si ya cambió, count = 0)
      // - method: CASH o BANK_TRANSFER (defensa en profundidad)
      //
      // Si count !== 1, otro proceso modificó el pago entre la lectura
      // y esta actualización (condición de carrera).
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
            status: dto.status,       // APPROVED o REJECTED
            verifiedById: verifierId, // Quién verificó (auditoría)
            verifiedAt: new Date(),   // Cuándo se verificó
          },
        });

      if (updatedPayment.count !== 1) {
        throw new ConflictException(
          'El pago ya fue procesado o no admite verificación manual.',
        );
      }

      // === SI SE APROBÓ: ACTUALIZAR LA OBLIGACIÓN Y EL ESTUDIANTE ===
      let studentStatus: 'ACTIVE' | null = null;

      if (dto.status === 'APPROVED') {
        // Actualiza la obligación a PAID (con optimistic locking)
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

        // Intenta activar/reactivar al estudiante si cumple las condiciones
        // (no tiene más deudas vencidas y está en PENDING_APPROVAL o SUSPENDED_FOR_DEBT)
        studentStatus =
          await this.activateStudentIfEligible(
            tx,
            payment.obligation.studentId,
            payment.obligation.category,
          );
      }

      // === RECUPERAR LOS DATOS FINALES PARA LA RESPUESTA ===
      //
      // Se re-lee el payment con todas las relaciones para devolver
      // una respuesta completa al frontend (incluye quién verificó,
      // el estado de la obligación, etc.)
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
            // Quién verificó el pago (para mostrar en el frontend)
            verifiedBy: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
                role: true,
              },
            },
            // Estado actual de la obligación (PAID si se aprobó)
            obligation: {
              select: {
                id: true,
                description: true,
                status: true,
              },
            },
          },
        });

      // Caso extremo: la fila fue eliminada entre la actualización y esta lectura
      if (!result) {
        throw new NotFoundException(
          'No se encontró el pago después de verificarlo.',
        );
      }

      // Respuesta final
      return {
        message:
          dto.status === 'APPROVED'
            ? 'Pago aprobado y obligación liquidada correctamente.'
            : 'Pago rechazado correctamente.',
        payment: {
          ...result,
          amount: Number(result.amount),  // Decimal → number
          currency: 'MXN',
        },
        // Solo se incluye el status del estudiante si se activó/reactivó
        student: {
          id: payment.obligation.studentId,
          ...(studentStatus ? { status: studentStatus } : {}),
        },
      };
    });
  }
}   
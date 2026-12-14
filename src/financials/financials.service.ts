// Injectable: marca la clase como proveedor inyectable por NestJS
// Logger: servicio de logging de NestJS. Permite escribir mensajes
//         estructurados a consola/archivo con niveles (log, warn, error, debug).
//         Se usa aquí para auditar la ejecución de los procesos automáticos
//         (cron jobs) sin depender de que alguien llame al endpoint manual.
// NotFoundException: 404 → el recurso solicitado no existe en la BD
// BadRequestException: 400 → los datos enviados son inválidos
import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
// Cron: decorador de @nestjs/schedule que ejecuta una función periódicamente
// según una expresión cron. Es el equivalente de "crontab" en Linux pero
// dentro del proceso Node.js (no necesita un scheduler externo).
//
// Formato de la expresión: "minuto hora día mes día-de-semana"
// Ejemplo: '20 0 * * *' → a las 00:20 de cada día
import { Cron } from '@nestjs/schedule';
// Servicio de Prisma: acceso a la base de datos
import { PrismaService } from '../prisma/prisma.service';
// DTO de validación para crear una obligación manual
import { CreateObligationDto } from './dto/create-obligation.dto';

// Zona horaria de Sonora (UTC-7, sin cambio de horario de verano).
// Se define como constante para que todos los métodos y crons la usen
// de forma consistente. Si la institución se mudara a otro estado,
// solo se cambia aquí.
const TIME_ZONE = 'America/Hermosillo';

// Servicio con la lógica de negocio de finanzas:
// - Generación automática de mensualidades (cron diurno)
// - Procesamiento de vencimientos y suspensiones (cron diurno)
// - Creación de obligaciones manuales (endpoint de admin/recepcionista)
// - Consulta de estado de cuenta del estudiante (endpoint de estudiante)
@Injectable()
export class FinancialsService {
  // Instancia del logger con el nombre de la clase como "tag".
  // En consola aparecerá como: [FinancialsService] Mensaje...
  // Esto permite filtrar logs de este servicio en producción.
  private readonly logger = new Logger(FinancialsService.name);

  // Inyección del cliente Prisma
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Obtiene la fecha actual de Sonora sin depender
   * de la zona horaria configurada en el servidor.
   *
   * ¿Por qué no usar new Date() directamente?
   * Porque el servidor podría estar en UTC, America/New_York, Asia/Tokyo, etc.
   * La fecha "hoy" debe ser la de la institución (Sonora), no la del servidor.
   *
   * ¿Por qué devolver un objeto { year, month, day, date } y no solo el Date?
   * Porque algunos métodos necesitan los componentes individuales (year, month)
   * para construir el billingPeriod (ej. "2026-12"), mientras que otros
   * necesitan el Date normalizado para comparar con campos @db.Date.
   * Devolver ambos evita re-parsear en cada método.
   */
  private getSonoraDate() {
    // Extrae la fecha local de Sonora usando Intl.DateTimeFormat.
    // 'en-CA' es el locale que produce YYYY-MM-DD, pero se usa formatToParts
    // para extraer cada componente individual de forma segura.
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());

    // Año (ej. 2026)
    const year = Number(
      parts.find((part) => part.type === 'year')?.value,
    );

    // Mes (ej. 12). Se usa como número para Date.UTC (que espera 0-11)
    // y como string padStart(2) para el billingPeriod (que espera "01"-"12")
    const month = Number(
      parts.find((part) => part.type === 'month')?.value,
    );

    // Día (ej. 14)
    const day = Number(
      parts.find((part) => part.type === 'day')?.value,
    );

    // Se devuelven los componentes individuales Y el Date normalizado
    // a medianoche UTC (comparable con campos @db.Date de PostgreSQL)
    return {
      year,
      month,
      day,
      date: new Date(Date.UTC(year, month - 1, day)),  // month - 1 porque Date.UTC es 0-index
    };
  }

  /**
   * Genera las mensualidades diariamente a las 00:20,
   * utilizando la zona horaria de Sonora.
   *
   * ¿Por qué a las 00:20 y no a las 00:00?
   * Porque el proceso de vencimientos (processOverdueObligations) se ejecuta
   * a las 00:10. Se deja un margen de 10 minutos para que el proceso de
   * vencimientos termine antes de que empiece la generación de mensualidades.
   * Si ambos se ejecutaran simultáneamente, podrían haber conflictos de
   * escritura en la tabla obligations.
   *
   * ¿Por qué solo a partir del día 10?
   * Es una regla de negocio: las mensualidades se generan el día 10 de cada mes
   * (no el día 1) para dar un margen de gracia. El billingPeriod es el mes
   * actual (ej. "2026-12") y la dueDate es el día 10 de ese mes.
   *
   * Idempotencia: usa createMany con skipDuplicates + el constraint
   * @@unique([enrollmentId, billingPeriod]) del schema. Si el cron se
   * ejecuta dos veces el mismo día (ej. por un reinicio del servidor),
   * la segunda ejecución no crea duplicados.
   */
  @Cron('20 0 * * *', {
    timeZone: TIME_ZONE,  // El cron se evalúa en la zona de Sonora, no en la del servidor
  })
  async generateMonthlyObligations() {
    const { year, month, day } = this.getSonoraDate();

    // Si no es el día 10 (o posterior) del mes, no se generan mensualidades.
    // Esto permite que el cron se ejecute todos los días pero solo "actúe"
    // a partir del día 10. Si el servidor se reinició el día 10 y el cron
    // no llegó a ejecutarse, al día siguiente (11) aún se ejecutaría.
    if (day < 10) {
      return {
        executed: false,
        message: 'Todavía no corresponde generar mensualidades.',
      };
    }

    // Fecha de facturación: siempre el día 10 del mes actual.
    // Ej: si hoy es 14 de diciembre de 2026 → billingDate = 2026-12-10
    const billingDate = new Date(
      Date.UTC(year, month - 1, 10),
    );

    // Período de facturación en formato "YYYY-MM" (ej. "2026-12").
    // Se usa como parte del constraint único @@unique([enrollmentId, billingPeriod])
    // para evitar generar dos mensualidades del mismo mes para la misma inscripción.
    const billingPeriod = [
      year,
      String(month).padStart(2, '0'),  // "12" → "12", "3" → "03"
    ].join('-');

    // Transacción para garantizar atomicidad:
    // o se generan TODAS las mensualidades o ninguna.
    return this.prisma.$transaction(async (tx) => {
      // === BLOQUEO EXCLUSIVO (pg_try_advisory_xact_lock) ===
      //
      // pg_try_advisory_xact_lock: intenta adquirir un lock global (no por fila)
      // con una clave numérica fija (824731906). Si otra transacción ya lo tiene,
      // NO espera: retorna false inmediatamente.
      //
      // ¿Por qué "try" y no "pg_advisory_xact_lock" (sin try)?
      // Porque este es un cron job: si ya hay una instancia ejecutándose
      // (ej. el servidor se reinició y el cron se disparó dos veces),
      // la segunda instancia debe SALIR RÁPIDO en vez de esperar.
      //
      // ¿Por qué 824731906 y no 824731905?
      // Cada proceso usa un número DIFERENTE para no bloquearse entre sí:
      // - 824731905: processOverdueObligations
      // - 824731906: generateMonthlyObligations
      // - 824731908: lockEnrollmentResource (enrollments, con hashtextextended)
      const lock = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(824731906) AS locked
      `;

      // Si no se pudo adquirir el lock, otra instancia ya está generando
      // mensualidades. Se loguea una advertencia y se sale sin hacer nada.
      if (!lock[0]?.locked) {
        this.logger.warn(
          'La generación de mensualidades ya está en ejecución.',
        );

        return {
          executed: false,
          billingPeriod,
          generated: 0,
        };
      }

      // === BUSCAR INSCRIPCIONES ACTIVAS EN PERIODOS VIGENTES ===
      //
      // Se buscan todas las inscripciones activas cuyo periodo académico
      // incluye la fecha de facturación (billingDate). Esto significa:
      // - El periodo debe haber iniciado ANTES o EN el día 10
      // - El periodo debe terminar DESPUÉS o EN el día 10
      //
      // Ej: periodo "2026-08-01" a "2027-06-30" con billingDate "2026-12-10"
      //   startDate (2026-08-01) <= 2026-12-10 → true
      //   endDate (2027-06-30) >= 2026-12-10 → true
      //   → La inscripción es candidata para generar mensualidad
      const enrollments = await tx.enrollment.findMany({
        where: {
          status: 'ACTIVE',
          group: {
            academicPeriod: {
              is: {
                startDate: { lte: billingDate },  // lte: less than or equal
                endDate: { gte: billingDate },    // gte: greater than or equal
              },
            },
          },
        },
        select: {
          id: true,
          studentId: true,
          group: {
            select: {
              subject: {
                select: {
                  name: true,         // Para la descripción de la obligación
                  monthlyCost: true,  // Para el monto de la mensualidad
                },
              },
            },
          },
        },
      });

      // === CONSTRUIR EL ARRAY DE OBLIGACIONES A CREAR ===
      //
      // Se filtra para excluir materias con monthlyCost = 0 (gratuitas)
      // y se mapea a la estructura que Prisma espera para createMany.
      const monthlyObligations = enrollments
        .filter(
          (enrollment) =>
            Number(enrollment.group.subject.monthlyCost) > 0,
        )
        .map((enrollment) => ({
          studentId: enrollment.studentId,
          enrollmentId: enrollment.id,
          category: 'MONTHLY' as const,  // "as const" fija el tipo literal
          description:
            `Mensualidad ${enrollment.group.subject.name} - ${billingPeriod}`,
          amount: enrollment.group.subject.monthlyCost,
          dueDate: billingDate,  // Vence el mismo día que se genera (día 10)
          billingPeriod,  // "2026-12" → parte del unique constraint
        }));

      // Si no hay mensualidades que generar (no hay inscripciones activas
      // o todas son gratuitas), se retorna temprano.
      if (monthlyObligations.length === 0) {
        return {
          executed: true,
          billingPeriod,
          candidates: 0,
          generated: 0,
          message: 'No hay mensualidades que generar.',
        };
      }

      // === CREAR LAS OBLIGACIONES EN LOTE ===
      //
      // createMany: inserta múltiples filas en una sola query SQL (más eficiente
      // que N llamadas a .create()). Es un "fast path" de Prisma que no retorna
      // las filas creadas (solo el count), por eso no se puede usar include/select.
      //
      // skipDuplicates: true → si alguna fila viola el constraint único
      // @@unique([enrollmentId, billingPeriod]), se ignora en vez de lanzar error.
      // Esto hace el proceso IDEMPOTENTE: si se ejecuta dos veces el mismo día,
      // la segunda vez no crea duplicados.
      const result = await tx.obligation.createMany({
        data: monthlyObligations,
        skipDuplicates: true,
      });

      // Resumen del proceso para logging y respuesta
      const summary = {
        executed: true,
        billingPeriod,
        candidates: monthlyObligations.length,  // Cuántas se intentaron crear
        generated: result.count,                 // Cuántas se crearon realmente
        duplicatesSkipped:
          monthlyObligations.length - result.count,  // Cuántas ya existían
        processedAt: new Date().toISOString(),   // Timestamp de ejecución
      };

      // Se loguea el resumen para auditoría en producción
      this.logger.log(
        `Generación mensual completada: ${JSON.stringify(summary)}`,
      );

      return summary;
    });
  }

  /**
   * Detecta obligaciones vencidas y actualiza las cuentas.
   * Se ejecuta diariamente a las 00:10, hora de Sonora.
   *
   * Este es el "corazón" del sistema de deudas. Hace tres cosas:
   * 1. Marca obligaciones PENDING con dueDate < hoy como OVERDUE
   * 2. Suspende cuentas ACTIVE que tienen al menos una obligación OVERDUE
   * 3. Reactiva cuentas SUSPENDED_FOR_DEBT que ya NO tienen obligaciones OVERDUE
   *
   * El paso 3 es crítico: cuando un estudiante paga su deuda, la obligación
   * pasa de OVERDUE a PAID. En la siguiente ejecución del cron, el estudiante
   * ya no tiene obligaciones OVERDUE, y su cuenta se reactiva automáticamente
   * sin intervención de un admin.
   *
   * Orden de ejecución respecto a generateMonthlyObligations:
   * - 00:10 → processOverdueObligations (marca vencidas, suspende, reactiva)
   * - 00:20 → generateMonthlyObligations (genera nuevas mensualidades)
   *
   * Si se invirtiera el orden, una mensualidad generada a las 00:20 con
   * dueDate = hoy NO se marcaría como OVERDUE hasta el día siguiente (00:10),
   * lo cual es correcto. Pero si se generara DESPUÉS del proceso de vencimientos,
   * no habría riesgo de que una mensualidad recién creada se marque como
   * vencida el mismo día.
   */
  @Cron('10 0 * * *', {
    timeZone: TIME_ZONE,
  })
  async processOverdueObligations() {
    const { date: today } = this.getSonoraDate();

    // Transacción para garantizar que los tres pasos sean atómicos:
    // o se procesan todos o ninguno.
    return this.prisma.$transaction(async (tx) => {
      // === BLOQUEO EXCLUSIVO ===
      // Mismo patrón que en generateMonthlyObligations pero con una clave
      // diferente (824731905) para no interferir con el otro proceso.
      const lock = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(824731905) AS locked
      `;

      if (!lock[0]?.locked) {
        this.logger.warn(
          'El proceso financiero ya está siendo ejecutado por otra instancia.',
        );

        return { executed: false };
      }

      // === PASO 1: Marcar obligaciones vencidas ===
      //
      // Busca todas las obligaciones que:
      // - Están en estado PENDING (aún no pagadas ni vencidas)
      // - Su dueDate es ANTERIOR a hoy (lt: less than, estricto)
      //
      // Y las actualiza a OVERDUE en una sola query (updateMany).
      //
      // Nota: dueDate < today (estricto) significa que una obligación
      // con dueDate = hoy AÚN no está vencida. Se vence mañana.
      // Esto da al estudiante el día completo para pagar.
      const overdueResult = await tx.obligation.updateMany({
        where: {
          status: 'PENDING',
          dueDate: {
            lt: today,  // estrictamente anterior a hoy
          },
        },
        data: {
          status: 'OVERDUE',
        },
      });

      // === PASO 2: Suspender cuentas con deudas vencidas ===
      //
      // Busca todos los estudiantes que tienen al menos una obligación
      // en estado OVERDUE, y suspende sus cuentas si están ACTIVE.
      //
      // Se usa "some" (existe al menos una) en vez de "every" (todas)
      // porque una sola deuda vencida es suficiente para suspender.
      const studentsWithDebt = await tx.student.findMany({
        where: {
          obligations: {
            some: {
              status: 'OVERDUE',  // Al menos una obligación vencida
            },
          },
        },
        select: {
          userId: true,  // Se necesita el userId (no el studentId) para actualizar User
        },
      });

      // Extrae los userIds para usarlos en el updateMany de User
      const userIdsWithDebt = studentsWithDebt.map(
        (student) => student.userId,
      );

      // Actualiza el estado de los usuarios de ACTIVE → SUSPENDED_FOR_DEBT.
      // La condición status: 'ACTIVE' en el where evita "suspender" a alguien
      // que ya está suspendido (idempotencia) o que está en otro estado
      // (ej. SUSPENDED_ADMINISTRATIVE no se sobreescribe).
      const suspendedResult =
        userIdsWithDebt.length > 0
          ? await tx.user.updateMany({
              where: {
                id: { in: userIdsWithDebt },
                status: 'ACTIVE',  // Solo se suspende si está activo
              },
              data: {
                status: 'SUSPENDED_FOR_DEBT',
              },
            })
          : { count: 0 };  // Si no hay usuarios con deuda, se saltea la query

      // === PASO 3: Reactivar cuentas que ya no tienen deudas vencidas ===
      //
      // Busca usuarios en estado SUSPENDED_FOR_DEBT cuyo perfil de estudiante
      // NO tenga NINGUNA obligación en estado OVERDUE.
      //
      // Esto cubre el caso: el estudiante pagó su deuda (la obligación pasó
      // de OVERDUE a PAID), y ahora el cron lo reactiva automáticamente.
      const usersToReactivate = await tx.user.findMany({
        where: {
          status: 'SUSPENDED_FOR_DEBT',
          student: {
            is: {
              obligations: {
                none: {
                  status: 'OVERDUE',  // NO tiene ninguna obligación vencida
                },
              },
            },
          },
        },
        select: {
          id: true,
        },
      });

      // Reactiva las cuentas encontradas: SUSPENDED_FOR_DEBT → ACTIVE
      const reactivatedResult =
        usersToReactivate.length > 0
          ? await tx.user.updateMany({
              where: {
                id: {
                  in: usersToReactivate.map((user) => user.id),
                },
                status: 'SUSPENDED_FOR_DEBT',  // Solo reactiva si está suspendido por deuda
              },
              data: {
                status: 'ACTIVE',
              },
            })
          : { count: 0 };

      // Resumen del proceso completo
      const result = {
        executed: true,
        overdueObligations: overdueResult.count,       // Cuántas se marcaron como vencidas
        suspendedAccounts: suspendedResult.count,      // Cuántas cuentas se suspendieron
        reactivatedAccounts: reactivatedResult.count,  // Cuántas cuentas se reactivaron
        processedAt: new Date().toISOString(),
      };

      // Se loguea para auditoría
      this.logger.log(
        `Proceso financiero completado: ${JSON.stringify(result)}`,
      );

      return result;
    });
  }

  /**
   * Registra una obligación financiera adicional.
   * Permite vencimiento el mismo día o en una fecha futura.
   *
   * Se usa cuando un ADMIN o RECEPTIONIST necesita cargar un cargo
   * manual a un estudiante (material, cuota especial, multa, etc.).
   * La categoría se fija como 'OTHER' porque las categorías ENROLLMENT
   * y MONTHLY se generan automáticamente por el sistema.
   */
  async createManualObligation(dto: CreateObligationDto) {
    // Busca el estudiante por su ID (no por userId, porque el DTO
    // recibe el studentId directamente)
    const student = await this.prisma.student.findUnique({
      where: {
        id: dto.studentId,
      },
      select: {
        id: true,
        enrollmentCode: true,  // Código de matrícula (para mostrar en la respuesta)
        user: {
          select: {
            firstName: true,
            lastName: true,
            status: true,  // Para verificar que el estudiante esté habilitado
          },
        },
      },
    });

    // Si no existe el estudiante, se responde 404
    if (!student) {
      throw new NotFoundException(
        'No se encontró el estudiante indicado.',
      );
    }

    // Validación de estado: no se pueden cargar obligaciones a:
    // - INACTIVE: el estudiante se desactivó voluntariamente (ya no está en el sistema)
    // - PENDING_APPROVAL: aún no ha sido aprobado (no tiene acceso al sistema)
    //
    // SÍ se permiten obligaciones para:
    // - ACTIVE: obviamente
    // - SUSPENDED_FOR_DEBT: puede tener más deudas (se le cobran igualmente)
    // - SUSPENDED_ADMINISTRATIVE: puede tener cargos pendientes
    if (
      student.user.status === 'INACTIVE' ||
      student.user.status === 'PENDING_APPROVAL'
    ) {
      throw new BadRequestException(
        'El estudiante no está habilitado para recibir obligaciones.',
      );
    }

    // === VALIDACIÓN DE FORMATO DE FECHA ===
    //
    // Aunque el DTO ya valida con @IsDateString({ strict: true }),
    // se re-valida aquí con un regex para extraer la fecha exacta
    // y verificar que sea una fecha real (no "2026-13-45").
    const datePattern = /^\d{4}-\d{2}-\d{2}$/;

    if (!datePattern.test(dto.dueDate)) {
      throw new BadRequestException(
        'La fecha debe tener el formato YYYY-MM-DD.',
      );
    }

    // Convierte el string a Date a medianoche UTC
    const dueDate = new Date(`${dto.dueDate}T00:00:00.000Z`);

    // Doble validación:
    // 1. Number.isNaN: si el string no es una fecha válida, Date devuelve Invalid Date
    // 2. toISOString().slice(0,10) !== dto.dueDate: verifica que la fecha "round-trip"
    //    correctamente. Ej: "2026-02-30" no existe, Date lo "corrige" a "2026-03-02",
    //    y el slice no coincide con el original → se rechaza.
    if (
      Number.isNaN(dueDate.getTime()) ||
      dueDate.toISOString().slice(0, 10) !== dto.dueDate
    ) {
      throw new BadRequestException(
        'La fecha límite de pago no es válida.',
      );
    }

    // === VALIDACIÓN DE FECHA MÍNIMA ===
    //
    // La fecha límite no puede ser anterior a "hoy" (en Sonora).
    // No tiene sentido crear una obligación que ya está vencida:
    // se debería crear con estado OVERDUE directamente (lógica diferente).
    //
    // Se permite dueDate = hoy: la obligación se crea PENDING y
    // mañana el cron la marcará como OVERDUE si no se paga.
    const { date: today } = this.getSonoraDate();

    if (dueDate < today) {
      throw new BadRequestException(
        'La fecha límite no puede ser anterior al día actual de Sonora.',
      );
    }

    // === CREAR LA OBLIGACIÓN ===
    const obligation = await this.prisma.obligation.create({
      data: {
        studentId: student.id,
        category: 'OTHER',  // Siempre OTHER para obligaciones manuales
        description: dto.description,
        amount: dto.amount,
        dueDate,
        status: 'PENDING',  // Inicia como pendiente; el cron la marcará OVERDUE si vence
      },
    });

    // Respuesta con los datos del estudiante y la obligación creada
    return {
      message: 'Obligación registrada correctamente.',
      student: {
        id: student.id,
        enrollmentCode: student.enrollmentCode,
        firstName: student.user.firstName,
        lastName: student.user.lastName,
      },
      obligation: {
        id: obligation.id,
        category: obligation.category,
        description: obligation.description,
        // Decimal → number para serialización JSON
        amount: Number(obligation.amount),
        dueDate: obligation.dueDate,
        status: obligation.status,
      },
      currency: 'MXN',
    };
  }

  /**
   * Consulta el estado de cuenta del estudiante autenticado.
   *
   * Retorna:
   * - Datos del estudiante (nombre, matrícula, email, estado)
   * - Resumen financiero (total, pagado, pendiente, vencido)
   * - Lista detallada de obligaciones con sus pagos
   *
   * Cálculo en CENTAVOS:
   * Para evitar errores de precisión flotante (0.1 + 0.2 ≠ 0.3 en JavaScript),
   * todos los cálculos se hacen en centavos (enteros) y se dividen por 100
   * solo al momento de construir la respuesta.
   */
  async getMyStatement(userId: string) {
    // Busca el estudiante con su usuario y todas sus obligaciones (con pagos)
    const student = await this.prisma.student.findUnique({
      where: {
        userId,
      },
      include: {
        user: {
          select: {
            firstName: true,
            lastName: true,
            email: true,
            status: true,
          },
        },
        // Todas las obligaciones ordenadas por fecha límite (más recientes primero)
        obligations: {
          orderBy: {
            dueDate: 'desc',
          },
          include: {
            // Los pagos de cada obligación, ordenados por fecha de creación
            payments: {
              orderBy: {
                createdAt: 'desc',
              },
            },
          },
        },
      },
    });

    if (!student) {
      throw new NotFoundException(
        'No se encontró el expediente financiero del estudiante.',
      );
    }

    // === TRANSFORMAR CADA OBLIGACIÓN ===
    //
    // Para cada obligación se calcula:
    // - amount: el monto total (en pesos)
    // - paidAmount: la suma de los pagos APROBADOS (en pesos)
    // - remainingAmount: amount - paidAmount (nunca negativo)
    //
    // Todo se calcula en centavos (enteros) para evitar errores de
    // precisión flotante. Ej: 1200.50 + 800.25 en floats puede dar
    // 2000.7499999999998, pero en centavos: 120050 + 80025 = 200075 (exacto).
    const obligations = student.obligations.map((obligation) => {
      // Suma de los pagos aprobados en CENTAVOS.
      // Se filtran solo los APPROVED: los PENDING y REJECTED no cuentan
      // como pago efectivo.
      const paidInCents = obligation.payments
        .filter((payment) => payment.status === 'APPROVED')
        .reduce(
          (total, payment) =>
            total + Math.round(Number(payment.amount) * 100),
          0,
        );

      // Monto total de la obligación en centavos
      const amountInCents = Math.round(
        Number(obligation.amount) * 100,
      );

      return {
        id: obligation.id,
        category: obligation.category,
        description: obligation.description,
        billingPeriod: obligation.billingPeriod,
        // Se dividen por 100 para devolver en pesos (2 decimales)
        amount: amountInCents / 100,
        paidAmount: paidInCents / 100,
        // remainingAmount: nunca negativo (si se pagó de más, el excedente
        // no se descuenta de otras obligaciones en este sistema)
        remainingAmount:
          Math.max(0, amountInCents - paidInCents) / 100,
        dueDate: obligation.dueDate,
        status: obligation.status,
        // Detalle de los pagos (para que el frontend muestre el historial)
        payments: obligation.payments.map((payment) => ({
          id: payment.id,
          amount: Number(payment.amount),
          method: payment.method,
          status: payment.status,
          reference: payment.reference,
          createdAt: payment.createdAt,
          verifiedAt: payment.verifiedAt,
        })),
      };
    });

    // === RESUMEN FINANCIERO GLOBAL ===
    //
    // Se calculan los totales en centavos y se dividen al final.
    // Esto garantiza que la suma de los individuales = el total
    // (con floats, la suma de 0.1 + 0.2 + 0.3 puede no ser 0.6).

    // Total de todas las obligaciones (sumado)
    const totalInCents = obligations.reduce(
      (sum, obligation) =>
        sum + Math.round(obligation.amount * 100),
      0,
    );

    // Total pagado (suma de paidAmount de todas las obligaciones)
    const paidInCents = obligations.reduce(
      (sum, obligation) =>
        sum + Math.round(obligation.paidAmount * 100),
      0,
    );

    // Total vencido: solo las obligaciones con status OVERDUE,
    // sumando su remainingAmount (lo que aún debe)
    const overdueInCents = obligations
      .filter((obligation) => obligation.status === 'OVERDUE')
      .reduce(
        (sum, obligation) =>
          sum + Math.round(obligation.remainingAmount * 100),
        0,
      );

    // Respuesta final
    return {
      // Datos del estudiante (se expande user con ...)
      student: {
        id: student.id,
        enrollmentCode: student.enrollmentCode,
        ...student.user,  // firstName, lastName, email, status
      },
      currency: 'MXN',
      // Resumen financiero
      summary: {
        totalObligations: totalInCents / 100,
        totalPaid: paidInCents / 100,
        totalRemaining:
          Math.max(0, totalInCents - paidInCents) / 100,
        totalOverdue: overdueInCents / 100,
        // Cantidad de obligaciones en estado vencido (para mostrar un badge en el frontend)
        overdueObligations: obligations.filter(
          (obligation) => obligation.status === 'OVERDUE',
        ).length,
      },
      // Lista completa de obligaciones con detalle de pagos
      obligations,
    };
  }
}   
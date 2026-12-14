// Excepciones de NestJS para manejar errores de negocio:
// - BadRequestException:  400 → datos inválidos o condición de negocio no cumple
// - ConflictException:    409 → conflicto de estado (cupo lleno, cruce de horario, serialización)
// - ForbiddenException:   403 → el usuario no tiene permiso (cuenta inactiva, adeudos, sin perfil)
// - Injectable:           decorador que marca la clase como proveedor inyectable por NestJS
// - NotFoundException:    404 → el recurso solicitado no existe en la BD
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
// Prisma: se importa el namespace para acceder a:
// - Prisma.TransactionClient: tipo del cliente de transacción (se usa en lockEnrollmentResource)
// - Prisma.PrismaClientKnownRequestError: clase de error con código P2034 (serializable isolation conflict)
// - Prisma.TransactionIsolationLevel: enum con los niveles de aislamiento disponibles
import { Prisma } from '../generated/prisma/client';
// Servicio de Prisma: wrapper del PrismaClient inyectable en todo el proyecto
import { PrismaService } from '../prisma/prisma.service';

// Servicio con la lógica de negocio de inscripciones académicas.
// Es el módulo más complejo del sistema porque debe coordinar
// múltiples restricciones de negocio simultáneamente (cupo, créditos,
// horarios, adeudos, periodo) bajo condiciones de concurrencia.
@Injectable()
export class EnrollmentsService {
  // Inyección del cliente Prisma
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Obtiene la fecha actual de Sonora y la normaliza
   * a medianoche UTC para comparar campos DATE.
   *
   * ¿Por qué "America/Hermosillo" y no "America/Mexico_City"?
   * Sonora es el único estado de México que NO observa el horario
   * de verano (DST). Usa UTC-7 todo el año, igual que Arizona (EE.UU.).
   * Si se usara "America/Mexico_City", la fecha podría estar desfasada
   * en 1 hora durante los meses de verano, lo que causaría que una
   * inscripción a las 00:30 AM de Sonora se procesara como "ayer"
   * en la lógica de fechas.
   *
   * ¿Por qué normalizar a medianoche UTC?
   * Los campos startDate y endDate en AcademicPeriod se almacenan como
   * @db.Date (solo fecha, sin hora). PostgreSQL los interpreta como
   * medianoche UTC. Para que la comparación "today >= startDate" sea
   * correcta, "today" también debe estar en medianoche UTC.
   */
  private getSonoraDate(): Date {
    // Intl.DateTimeFormat con timeZone: 'America/Hermosillo' extrae
    // la fecha local de Sonora sin importar la zona horaria del servidor.
    // Esto es crítico: el servidor podría estar en UTC, America/New_York,
    // etc., pero la fecha "hoy" debe ser la de la institución (Sonora).
    //
    // 'en-CA' es el locale que produce el formato YYYY-MM-DD por defecto,
    // pero aquí se usa formatToParts para extraer cada componente individual.
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Hermosillo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());

    // Extrae el año (ej. "2026")
    const year = Number(
      parts.find((part) => part.type === 'year')?.value,
    );

    // Extrae el mes (ej. "12"). Se resta 1 porque Date.UTC usa 0-index
    // (0 = enero, 11 = diciembre)
    const month = Number(
      parts.find((part) => part.type === 'month')?.value,
    );

    // Extrae el día (ej. "14")
    const day = Number(
      parts.find((part) => part.type === 'day')?.value,
    );

    // Crea un Date a medianoche UTC de esa fecha.
    // Resultado: 2026-12-14T00:00:00.000Z
    // Esto es directamente comparable con los campos @db.Date de PostgreSQL.
    return new Date(Date.UTC(year, month - 1, day));
  }

  /**
   * Convierte HH:mm a minutos para comparar horarios.
   *
   * Ejemplo: "09:30" → 9*60 + 30 = 570 minutos desde medianoche.
   * Esto permite comparar horarios con operadores numéricos simples
   * en vez de parsear Dates (que sería más pesado y propenso a bugs
   * por zonas horarias).
   */
  private toMinutes(time: string): number {
    // Validación con regex: acepta solo formato HH:mm donde:
    // - HH: 00 a 23 (no acepta "25:00" ni "9:30" sin cero a la izquierda)
    // - mm: 00 a 59
    // Si el formato no coincide, se lanza un error claro (no se intenta
    // parsear un string inválido que daría NaN).
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      throw new BadRequestException(
        `El formato de hora ${time} no es válido. Utiliza HH:mm.`,
      );
    }

    // Divide "09:30" en ["09", "30"] y convierte a números [9, 30]
    const [hours, minutes] = time.split(':').map(Number);

    // Convierte a minutos totales desde medianoche
    // Ej: 9h 30m → 570 minutos
    return hours * 60 + minutes;
  }

  /**
   * Bloquea un recurso durante la transacción actual.
   *
   * Usa pg_advisory_xact_lock: un "candado asesor" de PostgreSQL que:
   * - Es EXCLUSIVO: solo una transacción puede tener el lock a la vez
   * - Es AUTOMÁTICO: se libera al terminar la transacción (commit o rollback)
   * - Es por TRANSACCIÓN (xact): no se libera hasta el COMMIT/ROLLBACK
   *
   * ¿Por qué no usar SELECT ... FOR UPDATE?
   * FOR UPDATE bloquea una fila específica. Aquí se necesita bloquear
   * un "concepto" (un estudiante o un grupo) que no necesariamente
   * tiene una fila dedicada. El advisory lock es más flexible: se puede
   * usar con cualquier string como clave.
   *
   * ¿Por qué hashtextextended con un salt específico (824731908)?
   * pg_advisory_xact_lock acepta un bigint (64 bits). Como la clave es
   * un string (ej. "student:abc-123"), se necesita convertirla a un número.
   * hashtextextended hace ese trabajo. El salt (824731908) es un número
   * arbitrario que "nombrea" este espacio de locks: si otro módulo
   * (ej. pagos) usa hashtextextended con un salt DIFERENTE, los locks
   * no colisionarán aunque el string sea el mismo.
   *
   * ¿Por qué "MATERIALIZED"?
   * Sin MATERIALIZED, el optimizador de PostgreSQL podría "optimizar"
   * la CTE y ejecutar el lock fuera de orden o eliminarlo si no se usa
   * el resultado. MATERIALIZED fuerza que la CTE se evalúe como una
   * tabla temporal real, garantizando que el lock se ejecute.
   *
   * @param tx       Cliente de transacción (no el prisma global, sino el de la tx actual)
   * @param resource String que identifica el recurso a bloquear
   */
  private async lockEnrollmentResource(
    tx: Prisma.TransactionClient,
    resource: string,
  ): Promise<void> {
    await tx.$queryRaw`
      WITH lock_result AS MATERIALIZED (
        SELECT pg_advisory_xact_lock(
          hashtextextended(${resource}, 824731908)
        )
      )
      SELECT 1::int AS locked
      FROM lock_result
    `;
    // El SELECT 1 es irrelevante: lo que importa es que la CTE se ejecute
    // y el lock se adquiera. El resultado se descarta.
  }

  /**
   * Inscribe al estudiante autenticado en un grupo.
   *
   * Protecciones (en orden de verificación):
   * 1.  Perfil de estudiante existe
   * 2.  Lock de concurrencia (estudiante + grupo)
   * 3.  Cuenta activa
   * 4.  Sin obligaciones vencidas
   * 5.  Grupo existe
   * 6.  Docente activo
   * 7.  Grupo tiene horarios
   * 8.  Periodo académico vigente
   * 9.  Sin inscripción duplicada activa
   * 10. Sin materias duplicadas en el periodo
   * 11. No excede el límite de créditos
   * 12. Sin cruces de horarios
   * 13. Cupo disponible
   * 14. Cargo de inscripción sin duplicados
   *
   * Transacción con aislamiento SERIALIZABLE + retry:
   * - SERIALIZABLE es el nivel más estricto: PostgreSQL detecta
   *   conflictos de serialización y aborta una de las transacciones.
   * - Si se detecta un conflicto (P2034), se reintenta hasta 3 veces.
   * - Esto garantiza que dos estudiantes que se inscriben al mismo
   *   grupo al mismo tiempo no excedan la capacidad.
   */
  async create(userId: string, groupId: string) {
    // Máximo de reintentos ante conflictos de serialización.
    // 3 es un equilibrio: suficiente para transitorios, no tanto
    // como para hacer esperar al usuario indefinidamente.
    const maxRetries = 3;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        // $transaction con callback: Prisma abre una transacción,
        // ejecuta el callback, y hace COMMIT si no hay error
        // o ROLLBACK si se lanza una excepción.
        return await this.prisma.$transaction(
          async (tx) => {
            // ============================================================
            // PASO 1: Identificar al estudiante
            // ============================================================
            // Se busca solo el ID (select mínimo) para luego usarlo
            // como clave del advisory lock. No se trae todo el expediente
            // todavía porque primero se necesita el lock.
            const studentIdentity = await tx.student.findUnique({
              where: {
                userId,  // userId es @unique en Student (relación 1:1 con User)
              },
              select: {
                id: true,
              },
            });

            if (!studentIdentity) {
              throw new ForbiddenException(
                'No tienes un perfil de estudiante.',
              );
            }

            // ============================================================
            // PASO 2: Bloquear al estudiante
            // ============================================================
            // Este lock impide que el MISMO estudiante haga dos inscripciones
            // simultáneas que juntas excedan sus créditos máximos.
            //
            // Ejemplo del problema que evita:
            // - Estudiante tiene 25/30 créditos
            // - Pide inscribirse a Grupo A (6 créditos) y Grupo B (6 créditos) al mismo tiempo
            // - Sin lock: ambas transacciones leen 25 créditos, ambas pasan
            //   la validación (25+6=31 > 30... espera, no pasaría)
            // - Mejor ejemplo: tiene 24/30, pide Grupo A (6) y Grupo B (6)
            //   Sin lock: ambas leen 24, ambas calculan 30 ≤ 30 → ambas pasan
            //   → termina con 36 créditos (excede el límite)
            // Con lock: la segunda transacción espera a que la primera commitee,
            //   luego lee 30 créditos y rechaza la segunda.
            await this.lockEnrollmentResource(
              tx,
              `student:${studentIdentity.id}`,
            );

            // ============================================================
            // PASO 3: Bloquear el grupo
            // ============================================================
            // Este lock impide que dos estudiantes se inscriban al mismo
            // grupo simultáneamente cuando solo queda 1 cupo.
            //
            // Sin lock: ambos leen enrolledCount = 24 (capacidad 25),
            // ambos pasan la validación, ambos se inscriben → 26/25.
            // Con lock: el segundo espera, lee 25, y recibe "cupo lleno".
            await this.lockEnrollmentResource(
              tx,
              `group:${groupId}`,
            );

            // ============================================================
            // PASO 4: Consultar el expediente completo (ya con lock)
            // ============================================================
            // Ahora que se tiene el lock, se re-lee el expediente con
            // todos los datos necesarios. Se usa "re-lectura" porque
            // entre el paso 1 y aquí, otra transacción podría haber
            // modificado los datos (aunque es improbable con el lock).
            const student = await tx.student.findUnique({
              where: {
                id: studentIdentity.id,
              },
              include: {
                user: {
                  select: {
                    id: true,
                    status: true,  // Para verificar que la cuenta esté activa
                  },
                },
                // Trae solo las obligaciones VENCIDAS (OVERDUE).
                // Si hay al menos una, el estudiante no puede inscribirse.
                obligations: {
                  where: {
                    status: 'OVERDUE',
                  },
                  select: {
                    id: true,  // Solo necesita saber si existe, no el monto
                  },
                },
              },
            });

            if (!student) {
              throw new ForbiddenException(
                'No se encontró el expediente del estudiante.',
              );
            }

            // Fecha "hoy" en la zona de Sonora, normalizada a medianoche UTC
            const today = this.getSonoraDate();

            // ============================================================
            // PASO 5: Verificar que la cuenta esté activa
            // ============================================================
            if (student.user.status !== 'ACTIVE') {
              throw new ForbiddenException(
                'Tu cuenta no está activa y no puedes realizar inscripciones.',
              );
            }

            // ============================================================
            // PASO 6: Bloquear inscripciones con adeudos vencidos
            // ============================================================
            // Si el estudiante tiene al menos una obligación en estado OVERDUE,
            // no puede inscribirse. Esto es una regla de negocio: primero
            // regulariza, luego inscribe.
            if (student.obligations.length > 0) {
              throw new ForbiddenException(
                'Tienes obligaciones financieras vencidas. Regulariza tus pagos antes de inscribirte.',
              );
            }

            // ============================================================
            // PASO 7: Buscar el grupo con todas sus relaciones
            // ============================================================
            // Se trae el grupo con:
            // - subject: para verificar créditos, costos y duplicidad
            // - academicPeriod: para verificar fechas y límite de créditos
            // - teacher.user: para verificar que el docente esté activo
            // - schedules: para verificar horarios y cruces
            const group = await tx.group.findUnique({
              where: {
                id: groupId,
              },
              include: {
                subject: true,
                academicPeriod: true,
                teacher: {
                  include: {
                    user: {
                      select: {
                        status: true,
                      },
                    },
                  },
                },
                schedules: true,
              },
            });

            if (!group) {
              throw new NotFoundException(
                'No se encontró el grupo solicitado.',
              );
            }

            // ============================================================
            // PASO 8: Verificar que el docente esté activo
            // ============================================================
            // Si el profesor fue suspendido o desactivado, no se permiten
            // nuevas inscripciones en sus grupos.
            if (group.teacher.user.status !== 'ACTIVE') {
              throw new BadRequestException(
                'El docente asignado al grupo no está activo.',
              );
            }

            // ============================================================
            // PASO 9: Verificar que existan horarios
            // ============================================================
            // Un grupo sin horarios no es "listo" para inscripciones.
            // Esto evita que un estudiante se inscriba a un grupo que
            // aún no ha sido configurado por la administración.
            if (group.schedules.length === 0) {
              throw new BadRequestException(
                'El grupo todavía no tiene horarios configurados.',
              );
            }

            // ============================================================
            // PASO 10: Validar fechas del periodo académico
            // ============================================================
            // Convierte los campos @db.Date a Date para comparar con "today".
            // PostgreSQL almacena @db.Date como medianoche UTC, por lo que
            // new Date() sobre ese valor ya es comparable con getSonoraDate().
            const periodStart = new Date(
              group.academicPeriod.startDate,
            );

            const periodEnd = new Date(
              group.academicPeriod.endDate,
            );

            // Si "hoy" es antes del inicio del periodo, no se puede inscribir
            if (today < periodStart) {
              throw new BadRequestException(
                'El periodo académico todavía no ha iniciado.',
              );
            }

            // Si "hoy" es después del fin del periodo, no se puede inscribir
            if (today > periodEnd) {
              throw new BadRequestException(
                'El periodo académico ya finalizó.',
              );
            }

            // ============================================================
            // PASO 11: Buscar una inscripción anterior (duplicidad)
            // ============================================================
            // El schema tiene @@unique([studentId, groupId]) en Enrollment,
            // por lo que solo puede existir UNA fila por estudiante-grupo.
            // Si existe y está ACTIVE → es un intento de duplicidad.
            // Si existe y está CANCELLED → se puede "reactivar".
            const duplicateEnrollment =
              await tx.enrollment.findUnique({
                where: {
                  studentId_groupId: {
                    studentId: student.id,
                    groupId,
                  },
                },
              });

            if (
              duplicateEnrollment &&
              duplicateEnrollment.status === 'ACTIVE'
            ) {
              throw new ConflictException(
                'Ya estás inscrito en este grupo.',
              );
            }
            // Si duplicateEnrollment existe pero está CANCELLED, se permite
            // reactivarla más abajo (paso 18).

            // ============================================================
            // PASO 12: Obtener inscripciones activas del periodo
            // ============================================================
            // Trae todas las inscripciones activas del estudiante en el
            // MISMO periodo académico. Se necesitan para:
            // - Verificar duplicidad de materia (paso 13)
            // - Calcular créditos totales (paso 14)
            // - Detectar cruces de horario (paso 15)
            const activeEnrollments =
              await tx.enrollment.findMany({
                where: {
                  studentId: student.id,
                  status: 'ACTIVE',
                  group: {
                    academicPeriodId: group.academicPeriodId,  // Mismo periodo
                  },
                },
                include: {
                  group: {
                    include: {
                      subject: true,     // Para verificar duplicidad de materia
                      schedules: true,   // Para detectar cruces de horario
                    },
                  },
                },
              });

            // ============================================================
            // PASO 13: Evitar materias duplicadas
            // ============================================================
            // Un estudiante no puede inscribirse a dos grupos de la MISMA
            // materia en el mismo periodo (ej. dos grupos de "Matemáticas I").
            // Se compara por subjectId (no por nombre, que podría cambiar).
            const alreadyEnrolledInSubject =
              activeEnrollments.some(
                (enrollment) =>
                  enrollment.group.subjectId === group.subjectId,
              );

            if (alreadyEnrolledInSubject) {
              throw new ConflictException(
                'Ya tienes una inscripción activa en esta materia durante el periodo académico.',
              );
            }

            // ============================================================
            // PASO 14: Calcular los créditos actuales
            // ============================================================
            // Suma los créditos de todas las materias a las que ya está
            // inscrito en este periodo.
            const currentCredits = activeEnrollments.reduce(
              (total, enrollment) =>
                total + enrollment.group.subject.credits,
              0,
            );

            // Créditos totales si se agrega la nueva inscripción
            const newTotalCredits =
              currentCredits + group.subject.credits;

            // Si excede el máximo del periodo, se rechaza
            if (
              newTotalCredits >
              group.academicPeriod.maxCredits
            ) {
              throw new BadRequestException(
                `La inscripción excede el límite de créditos. Créditos actuales: ${currentCredits}. Créditos de la materia: ${group.subject.credits}. Máximo permitido: ${group.academicPeriod.maxCredits}.`,
              );
            }

            // ============================================================
            // PASO 15: Validar cruces de horarios
            // ============================================================
            // Algoritmo de detección de solapamiento (overlap):
            // Dos intervalos [A_start, A_end) y [B_start, B_end) se solapan
            // si y solo si: A_start < B_end AND B_start < A_end
            //
            // Ejemplo:
            //   Nuevo:  Lunes 08:00 - 09:30
            //   Existente: Lunes 09:00 - 10:30
            //   480 < 630 (true) AND 540 < 570 (true) → CRUCE
            //
            //   Nuevo:  Lunes 08:00 - 09:30
            //   Existente: Lunes 09:30 - 11:00
            //   480 < 660 (true) AND 570 < 570 (FALSE) → SIN CRUCE (se tocan pero no se solapan)
            for (const newSchedule of group.schedules) {
              const newStart = this.toMinutes(
                newSchedule.startTime,
              );

              const newEnd = this.toMinutes(
                newSchedule.endTime,
              );

              // Validación defensiva: si el horario del grupo nuevo es
              // inválido (fin ≤ inicio), es un error de configuración
              if (newEnd <= newStart) {
                throw new BadRequestException(
                  'Un horario del grupo tiene una hora final inválida.',
                );
              }

              // Compara contra CADA horario de CADA inscripción activa
              for (const enrollment of activeEnrollments) {
                for (const existingSchedule of enrollment.group
                  .schedules) {

                  // Solo se comparan horarios del MISMO día.
                  // Un horario de lunes no puede cruzar con uno de martes.
                  if (
                    existingSchedule.day !== newSchedule.day
                  ) {
                    continue;
                  }

                  const existingStart = this.toMinutes(
                    existingSchedule.startTime,
                  );

                  const existingEnd = this.toMinutes(
                    existingSchedule.endTime,
                  );

                  // Validación defensiva del horario existente
                  if (existingEnd <= existingStart) {
                    throw new BadRequestException(
                      `El grupo ${enrollment.group.name} tiene un horario inválido.`,
                    );
                  }

                  // Detección de solapamiento (overlap)
                  const overlaps =
                    newStart < existingEnd &&
                    newEnd > existingStart;

                  if (overlaps) {
                    throw new ConflictException(
                      `Existe un cruce de horario con el grupo ${enrollment.group.name}.`,
                    );
                  }
                }
              }
            }

            // ============================================================
            // PASO 16: Validar capacidad del grupo
            // ============================================================
            // Cuenta cuántas inscripciones activas tiene el grupo.
            // Si ya alcanzó la capacidad, no se puede inscribir más.
            //
            // Nota: este count es confiable porque se tiene el advisory lock
            // del grupo (paso 3), por lo que ninguna otra transacción puede
            // modificar el count entre esta lectura y el create/update.
            const enrolledCount = await tx.enrollment.count({
              where: {
                groupId,
                status: 'ACTIVE',
              },
            });

            if (enrolledCount >= group.capacity) {
              throw new ConflictException(
                'El grupo ya alcanzó su capacidad máxima.',
              );
            }

            // ============================================================
            // PASO 17: Consultar el cargo de inscripción anterior
            // ============================================================
            // Si el estudiante se inscribió antes y canceló, podría tener
            // un cargo de inscripción (billingPeriod: 'INSCRIP') que aún
            // no haya pagado. En ese caso, no se puede reactivar hasta
            // que pague.
            //
            // billingPeriod: 'INSCRIP' es un valor especial (no es un mes
            // como '2026-03') que identifica el cargo único de inscripción.
            const enrollmentCost = Number(
              group.subject.enrollmentCost,
            );

            const previousEnrollmentFee = duplicateEnrollment
              ? await tx.obligation.findFirst({
                  where: {
                    enrollmentId: duplicateEnrollment.id,
                    billingPeriod: 'INSCRIP',
                  },
                })
              : null;

            // Si existe un cargo anterior que NO está pagado, se bloquea
            // la reactivación hasta que se regularice.
            if (
              previousEnrollmentFee &&
              previousEnrollmentFee.status !== 'PAID'
            ) {
              throw new ConflictException(
                'No puedes reactivar esta inscripción porque tiene un cargo de inscripción pendiente o vencido. Regulariza el pago primero.',
              );
            }

            // ============================================================
            // PASO 18: Crear o reactivar la inscripción
            // ============================================================
            // Si ya existía una inscripción cancelada → se reactiva (update)
            // Si no existía → se crea una nueva (create)
            const enrollment = duplicateEnrollment
              ? await tx.enrollment.update({
                  where: {
                    id: duplicateEnrollment.id,
                  },
                  data: {
                    status: 'ACTIVE',  // De CANCELLED → ACTIVE
                  },
                })
              : await tx.enrollment.create({
                  data: {
                    studentId: student.id,
                    groupId,
                    status: 'ACTIVE',
                  },
                });

            // ============================================================
            // PASO 19: Calcular la fecha límite del cargo
            // ============================================================
            // El cargo de inscripción vence 10 días naturales después de
            // la fecha de inscripción. Se usa setUTCDate para no tener
            // problemas de zona horaria (la fecha ya está en UTC).
            const enrollmentDueDate = new Date(today);

            enrollmentDueDate.setUTCDate(
              enrollmentDueDate.getUTCDate() + 10,
            );

            // ============================================================
            // PASO 20: Crear el cargo de inscripción cuando corresponda
            // ============================================================
            // Solo se crea si:
            // - El costo de inscripción es mayor a 0 (algunas materias
            //   podrían ser gratuitas)
            // - No existe un cargo anterior (evita duplicados)
            //
            // createMany con skipDuplicates: si por alguna razón ya existe
            // una obligación con los mismos valores únicos
            // (enrollmentId + billingPeriod), se ignora en vez de lanzar error.
            let enrollmentFeeGenerated = false;

            if (
              enrollmentCost > 0 &&
              !previousEnrollmentFee
            ) {
              const result = await tx.obligation.createMany({
                data: [
                  {
                    studentId: student.id,
                    enrollmentId: enrollment.id,
                    category: 'ENROLLMENT',
                    description: `Inscripción a la materia ${group.subject.name}`,
                    amount: group.subject.enrollmentCost,
                    dueDate: enrollmentDueDate,
                    status: 'PENDING',
                    billingPeriod: 'INSCRIP',  // Identificador especial del cargo de inscripción
                  },
                ],
                skipDuplicates: true,  // Si el unique constraint se viola, no lanza error
              });

              // count > 0 significa que se creó al menos una fila
              enrollmentFeeGenerated = result.count > 0;
            }

            // ============================================================
            // PASO 21: Calcular lugares disponibles y construir respuesta
            // ============================================================
            // Lugares restantes DESPUÉS de esta inscripción:
            // capacidad - (anteriores + 1 por la actual)
            const availableSeats = Math.max(
              0,
              group.capacity - enrolledCount - 1,
            );

            // Respuesta completa con resumen académico, datos del grupo
            // y estado del cargo de inscripción
            return {
              // Mensaje diferente según si fue creación o reactivación
              message: duplicateEnrollment
                ? 'Tu inscripción fue reactivada correctamente.'
                : 'Inscripción realizada correctamente.',
              enrollment,
              // Resumen de créditos para que el frontend muestre la carga
              academicSummary: {
                currentCredits,
                addedCredits: group.subject.credits,
                totalCredits: newTotalCredits,
                maxCredits: group.academicPeriod.maxCredits,
              },
              // Datos del grupo inscrito
              group: {
                id: group.id,
                name: group.name,
                subject: group.subject.name,
                subjectCode: group.subject.code,
                enrollmentCost,
                monthlyCost: Number(
                  group.subject.monthlyCost,
                ),
                capacity: group.capacity,
                enrolledCount: enrolledCount + 1,  // +1 por esta inscripción
                availableSeats,
              },
              // Estado del cargo de inscripción (para que el frontend
              // sepa si debe mostrar un botón de "Pagar inscripción")
              enrollmentFee: {
                generated: enrollmentFeeGenerated,
                alreadyPaid:
                  previousEnrollmentFee?.status === 'PAID',
                amount: enrollmentCost,
                currency: 'MXN',
                dueDate:
                  enrollmentCost > 0 &&
                  !previousEnrollmentFee
                    ? enrollmentDueDate
                    : previousEnrollmentFee?.dueDate ?? null,
              },
            };
          },
          // ============================================================
          // NIVEL DE AISLAMIENTO: SERIALIZABLE
          // ============================================================
          // Es el nivel más estricto de PostgreSQL. Garantiza que la
          // transacción produzca el mismo resultado que si se ejecutara
          // en serie (una a la vez), aunque en realidad se ejecuten en paralelo.
          //
          // ¿Por qué no usar READ COMMITTED (default)?
          // Con READ COMMITTED, dos transacciones podrían leer el mismo
          // enrolledCount antes de que cualquiera commitee, y ambas
          // pasarían la validación de cupo. Con SERIALIZABLE, PostgreSQL
          // detecta el conflicto y aborta una de las dos (P2034).
          //
          // Trade-off: SERIALIZABLE tiene más overhead (PostgreSQL debe
          // hacer "predicate locking" y puede abortar transacciones),
          // pero para inscripciones (baja frecuencia, alta criticidad)
          // es la opción correcta.
          {
            isolationLevel:
              Prisma.TransactionIsolationLevel.Serializable,
          },
        );
      } catch (error) {
        // ============================================================
        // MANEJO DE CONFLICTOS DE SERIALIZACIÓN (RETRY)
        // ============================================================
        // P2034 es el código de Prisma para "serialization_failure" en
        // PostgreSQL. Ocurre cuando dos transacciones SERIALIZABLE
        // modifican datos que se solapan y PostgreSQL debe abortar una.
        //
        // La estrategia es: si es un conflicto de serialización y aún
        // quedan reintentos, se reintenta la transacción completa.
        // El advisory lock se libera automáticamente con el rollback,
        // por lo que el reintento puede adquirir los locks de nuevo.
        const isSerializationConflict =
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2034';

        // Si es un conflicto de serialización y no es el último intento,
        // se reintenta (continue → va a la siguiente iteración del for)
        if (isSerializationConflict && attempt < maxRetries) {
          continue;
        }

        // Si es un conflicto de serialización pero ya se agotaron los reintentos,
        // se informa al usuario que intente de nuevo más tarde
        if (isSerializationConflict) {
          throw new ConflictException(
            'No fue posible completar la inscripción debido a operaciones simultáneas. Intenta nuevamente.',
          );
        }

        // Si es OTRO tipo de error (BadRequest, Forbidden, etc.),
        // se re-lanza tal cual para que el handler global de NestJS
        // lo convierta en la respuesta HTTP correspondiente
        throw error;
      }
    }

    // Esta línea es un "safety net": no debería alcanzarse porque el
    // for siempre retorna (éxito) o lanza (error). Se incluye por
    // convención para que TypeScript no queje sobre "no return at end of function".
    throw new ConflictException(
      'No fue posible completar la inscripción.',
    );
  }

  /**
   * Consulta las inscripciones del estudiante autenticado.
   *
   * Retorna todas las inscripciones (activas y canceladas) ordenadas
   * por fecha de creación (más recientes primero), con todos los datos
   * del grupo, materia, periodo, horarios y docente.
   */
  async findMyEnrollments(userId: string) {
    // Verifica que el usuario tenga perfil de estudiante
    const student = await this.prisma.student.findUnique({
      where: {
        userId,
      },
      select: {
        id: true,
      },
    });

    if (!student) {
      throw new NotFoundException(
        'No se encontró el expediente del estudiante.',
      );
    }

    // Busca todas las inscripciones del estudiante (sin filtrar por status,
    // para que el frontend pueda mostrar también las canceladas en gris)
    const enrollments = await this.prisma.enrollment.findMany({
      where: {
        studentId: student.id,
      },
      orderBy: {
        createdAt: 'desc',  // Más recientes primero
      },
      // Include con relaciones anidadas:
      // enrollment → group → subject, academicPeriod, schedules, teacher → user
      include: {
        group: {
          include: {
            subject: true,
            academicPeriod: true,
            // Horarios ordenados por día (lunes, martes, ...)
            schedules: {
              orderBy: {
                day: 'asc',  // Enum WeekDay: MONDAY < TUESDAY < ... < SUNDAY
              },
            },
            teacher: {
              include: {
                user: {
                  select: {
                    firstName: true,
                    lastName: true,
                    email: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    // Transforma el resultado para:
    // 1. Formatear la respuesta (solo los campos que el frontend necesita)
    // 2. Convertir Decimal → number (Prisma devuelve Decimal como objeto)
    // 3. Estructurar las relaciones de forma plana para el frontend
    return enrollments.map((enrollment) => ({
      id: enrollment.id,
      status: enrollment.status,
      createdAt: enrollment.createdAt,
      group: {
        id: enrollment.group.id,
        name: enrollment.group.name,
        capacity: enrollment.group.capacity,
        // Datos de la materia
        subject: {
          id: enrollment.group.subject.id,
          code: enrollment.group.subject.code,
          name: enrollment.group.subject.name,
          credits: enrollment.group.subject.credits,
          // Decimal → number para serialización JSON
          enrollmentCost: Number(
            enrollment.group.subject.enrollmentCost,
          ),
          monthlyCost: Number(
            enrollment.group.subject.monthlyCost,
          ),
        },
        // Datos del periodo académico
        academicPeriod: {
          id: enrollment.group.academicPeriod.id,
          name: enrollment.group.academicPeriod.name,
          startDate: enrollment.group.academicPeriod.startDate,
          endDate: enrollment.group.academicPeriod.endDate,
          maxCredits: enrollment.group.academicPeriod.maxCredits,
        },
        // Horarios del grupo (ya ordenados por día)
        schedules: enrollment.group.schedules.map((schedule) => ({
          id: schedule.id,
          day: schedule.day,
          startTime: schedule.startTime,
          endTime: schedule.endTime,
        })),
        // Datos del docente
        teacher: {
          firstName:
            enrollment.group.teacher.user.firstName,
          lastName:
            enrollment.group.teacher.user.lastName,
          email:
            enrollment.group.teacher.user.email,
          specialty:
            enrollment.group.teacher.specialty,
        },
      },
    }));
  }
}   
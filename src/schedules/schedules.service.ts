// Excepciones de NestJS para manejar errores de negocio:
// - BadRequestException:  400 → datos inválidos (horario inválido, docente inactivo)
// - ConflictException:    409 → conflicto de estado (cruce de horario, serialización)
// - ForbiddenException:   403 → el usuario no tiene permiso para acceder al recurso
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
// - Prisma.TransactionClient: tipo del cliente de transacción (se usa en lockResource)
// - Prisma.PrismaClientKnownRequestError: clase de error con código P2034 (serializable isolation conflict)
// - Prisma.TransactionIsolationLevel: enum con los niveles de aislamiento disponibles
import { Prisma } from '../generated/prisma/client';
// Servicio de Prisma: wrapper del PrismaClient inyectable en todo el proyecto
import { PrismaService } from '../prisma/prisma.service';
// DTO de validación para crear un horario (groupId, day, startTime, endTime)
import { CreateScheduleDto } from './dto/create-schedule.dto';

// Servicio con la lógica de negocio de horarios académicos.
//
// Un horario define CUÁNDO se imparte un grupo (día + hora de inicio + hora de fin).
// Un grupo puede tener varios horarios (ej. lunes 08:00-09:30 Y miércoles 10:00-11:30).
//
// Este servicio gestiona:
// - Creación de horarios (verificando cruces con el grupo y el docente)
// - Listado de horarios con filtrado por rol del usuario
// - Consulta de horarios de un grupo específico
//
// Patrones de seguridad utilizados:
// - Advisory locks compartidos con GroupsService (salt 824731909):
//   impiden que se creen horarios y se reasigne un docente simultáneamente
// - Transacción SERIALIZABLE + retry: garantiza consistencia bajo concurrencia
// - Detección de solapamiento (overlap): previene cruces de horario
@Injectable()
export class SchedulesService {
  // Inyección del cliente Prisma
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Bloquea un recurso durante la transacción actual.
   *
   * Usa pg_advisory_xact_lock con hashtextextended y un salt específico
   * (824731909) que es COMPARTIDO con GroupsService. Esto significa que:
   * - Si GroupsService está reasignando el docente de un grupo,
   *   SchedulesService no puede crear/modificar horarios de ese grupo
   *   simultáneamente (y viceversa).
   * - El salt 824731909 es diferente al de otros módulos:
   *   - 824731905: processOverdueObligations (crons de finanzas)
   *   - 824731906: generateMonthlyObligations (crons de finanzas)
   *   - 824731907: lockObligation (pagos)
   *   - 824731908: lockEnrollmentResource (inscripciones)
   *   - 824731909: lockResource (horarios Y grupos) ← ESTE (compartido)
   *
   * ¿Por qué "MATERIALIZED"?
   * Sin MATERIALIZED, el optimizador de PostgreSQL podría reordenar o eliminar
   * la CTE si no se usa su resultado. MATERIALIZED fuerza que la CTE se evalúe
   * como una tabla temporal real, garantizando que el lock se ejecute.
   *
   * @param tx       Cliente de transacción (no el prisma global)
   * @param resource String que identifica el recurso (ej. "group:abc-123", "teacher:xyz-456")
   */
  private async lockResource(
    tx: Prisma.TransactionClient,
    resource: string,
  ): Promise<void> {
    await tx.$queryRaw`
      WITH lock_result AS MATERIALIZED (
        SELECT pg_advisory_xact_lock(
          hashtextextended(${resource}, 824731909)
        )
      )
      SELECT 1::int AS locked
      FROM lock_result
    `;
    // El lock se libera automáticamente al terminar la transacción (COMMIT o ROLLBACK)
  }

  /**
   * Crea un nuevo horario para un grupo.
   *
   * Verificaciones (en orden):
   * 1. endTime > startTime (el horario no puede terminar antes de empezar)
   * 2. El grupo existe
   * 3. El docente del grupo está activo
   * 4. No hay solapamiento con otros horarios del MISMO grupo (mismo día)
   * 5. No hay solapamiento con otros grupos del MISMO docente (mismo día)
   *
   * Usa transacción SERIALIZABLE + advisory locks + retry para proteger
   * contra condiciones de carrera (ej. dos admins creando horarios
   * simultáneamente para el mismo grupo o docente).
   */
  async create(dto: CreateScheduleDto) {
    // Convierte las horas a minutos desde medianoche para comparar numéricamente.
    // Ej: "08:00" → 480, "09:30" → 570
    const start = this.toMinutes(dto.startTime);
    const end = this.toMinutes(dto.endTime);

    // Validación básica: la hora de fin debe ser estrictamente posterior
    // a la hora de inicio. Un horario de 09:00 a 08:00 no tiene sentido.
    if (end <= start) {
      throw new BadRequestException(
        'La hora de finalización debe ser posterior a la hora de inicio.',
      );
    }

    // Máximo de reintentos ante conflictos de serialización (P2034)
    const maxRetries = 3;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            // ============================================================
            // PASO 1: Bloquear el grupo
            // ============================================================
            // Impide que otra transacción (ej. GroupsService reasignando
            // el docente, o otro create de horario) modifique este grupo
            // simultáneamente.
            //
            // El orden de los locks importa: SIEMPRE se bloquea el grupo
            // primero y el docente después. Si se invirtiera el orden,
            // dos transacciones que bloquean en órdenes diferentes podrían
            // causar un deadlock (A tiene lock de grupo y espera lock de
            // docente; B tiene lock de docente y espera lock de grupo).
            await this.lockResource(tx, `group:${dto.groupId}`);

            // Busca el grupo con su docente (para obtener el teacherId)
            const group = await tx.group.findUnique({
              where: { id: dto.groupId },
              include: {
                teacher: {
                  include: {
                    user: {
                      select: {
                        status: true,  // Para verificar que el docente esté activo
                      },
                    },
                  },
                },
              },
            });

            if (!group) {
              throw new NotFoundException(
                'No se encontró el grupo.',
              );
            }

            // ============================================================
            // PASO 2: Bloquear al docente
            // ============================================================
            // Impide que se creen horarios para DOS grupos del mismo docente
            // simultáneamente sin verificar cruces entre ambos.
            //
            // Sin este lock: dos admins podrían crear "Lunes 08:00-09:30"
            // para Grupo A y "Lunes 09:00-10:30" para Grupo B al mismo tiempo.
            // Ambos leerían que el docente no tiene horarios ese día, ambos
            // pasarían la validación, y el docente terminaría con un cruce.
            await this.lockResource(
              tx,
              `teacher:${group.teacherId}`,
            );

            // ============================================================
            // PASO 3: Re-leer el grupo (después de los locks)
            // ============================================================
            // Se re-lee el grupo porque entre la primera lectura y la
            // adquisición de los locks, otra transacción podría haber
            // modificado el grupo (ej. reasignó el docente).
            //
            // Con los locks ya adquiridos, esta lectura es "fresca":
            // ninguna otra transacción puede modificar el grupo o el
            // docente hasta que esta transacción termine.
            const currentGroup = await tx.group.findUnique({
              where: { id: dto.groupId },
              include: {
                teacher: {
                  include: {
                    user: {
                      select: {
                        status: true,
                      },
                    },
                  },
                },
              },
            });

            if (!currentGroup) {
              throw new NotFoundException(
                'No se encontró el grupo.',
              );
            }

            // ============================================================
            // PASO 4: Verificar que el docente esté activo
            // ============================================================
            // Si el profesor fue suspendido o desactivado, no se permiten
            // nuevos horarios en sus grupos.
            if (currentGroup.teacher.user.status !== 'ACTIVE') {
              throw new BadRequestException(
                'No se puede asignar un horario a un grupo cuyo docente no está activo.',
              );
            }

            // ============================================================
            // PASO 5: Verificar cruces con otros horarios del MISMO grupo
            // ============================================================
            //
            // Busca los horarios existentes del grupo en el MISMO día.
            // Solo se comparan horarios del mismo día porque un horario
            // de lunes no puede cruzar con uno de martes.
            //
            // "dto.day as any": se usa "as any" porque el DTO declara
            // day como string, pero Prisma espera el enum WeekDay.
            // El valor ya fue validado por @IsIn(WEEK_DAYS) en el DTO,
            // así que es seguro hacer el cast.
            const groupSchedules = await tx.schedule.findMany({
              where: {
                groupId: dto.groupId,
                day: dto.day as any,  // string → enum WeekDay
              },
            });

            // Verifica si CUALQUIER horario existente del grupo se solapa
            // con el nuevo horario propuesto.
            const groupConflict = groupSchedules.some(
              (schedule) =>
                this.overlaps(
                  start,
                  end,
                  this.toMinutes(schedule.startTime),
                  this.toMinutes(schedule.endTime),
                ),
            );

            if (groupConflict) {
              throw new ConflictException(
                'El grupo ya tiene un horario que se cruza con ese bloque.',
              );
            }

            // ============================================================
            // PASO 6: Verificar cruces con otros grupos del MISMO docente
            // ============================================================
            //
            // Busca TODOS los horarios del día indicado que pertenezcan
            // a grupos impartidos por el MISMO docente (excluyendo
            // implícitamente el grupo actual porque ya se verificó arriba).
            //
            // where: {
            //   day: dto.day,                    // Mismo día
            //   group: {
            //     teacherId: currentGroup.teacherId  // Mismo docente
            //   }
            // }
            const teacherSchedules = await tx.schedule.findMany({
              where: {
                day: dto.day as any,
                group: {
                  teacherId: currentGroup.teacherId,
                },
              },
              include: {
                group: {
                  select: {
                    name: true,  // Para el mensaje de error
                  },
                },
              },
            });

            // Busca el PRIMER horario que se solape (find en vez de some)
            // para poder incluir el nombre del grupo en el mensaje de error.
            const teacherConflict = teacherSchedules.find(
              (schedule) =>
                this.overlaps(
                  start,
                  end,
                  this.toMinutes(schedule.startTime),
                  this.toMinutes(schedule.endTime),
                ),
            );

            if (teacherConflict) {
              // Se especifica el nombre del grupo que causa el cruce
              // para que el admin sepa qué grupo mover o reasignar
              throw new ConflictException(
                `El docente ya tiene otro grupo (${teacherConflict.group.name}) en ese horario.`,
              );
            }

            // ============================================================
            // PASO 7: Crear el horario
            // ============================================================
            // Todas las verificaciones pasaron: se crea el horario.
            // Se usa include para devolver la respuesta completa con
            // los datos del grupo, docente y materia.
            return tx.schedule.create({
              data: {
                groupId: dto.groupId,
                day: dto.day as any,  // string → enum WeekDay
                startTime: dto.startTime,  // "08:00"
                endTime: dto.endTime,      // "09:30"
              },
              // Include con relaciones anidadas para la respuesta:
              include: {
                group: {
                  select: {
                    id: true,
                    name: true,
                    // Datos del docente (para mostrar en el frontend)
                    teacher: {
                      include: {
                        user: {
                          select: {
                            firstName: true,
                            lastName: true,
                          },
                        },
                      },
                    },
                    // Datos de la materia (para contexto)
                    subject: {
                      select: {
                        name: true,
                        code: true,
                      },
                    },
                  },
                },
              },
            });
          },
          // ============================================================
          // NIVEL DE AISLAMIENTO: SERIALIZABLE
          // ============================================================
          // Garantiza que la creación del horario sea atómica respecto a
          // otras operaciones sobre el mismo grupo o docente. Si hay
          // conflicto, PostgreSQL aborta una transacción (P2034) y se
          // reintenta.
          {
            isolationLevel:
              Prisma.TransactionIsolationLevel.Serializable,
          },
        );
      } catch (error) {
        // Manejo de conflictos de serialización (P2034):
        // Si es un conflicto transitorio y quedan reintentos, se reintenta.
        const serializationConflict =
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2034';

        if (serializationConflict && attempt < maxRetries) {
          continue;  // Reintenta la transacción completa
        }

        // Si se agotaron los reintentos, se informa al usuario
        if (serializationConflict) {
          throw new ConflictException(
            'No fue posible asignar el horario debido a operaciones simultáneas. Intenta nuevamente.',
          );
        }

        // Otros errores (NotFound, Conflict, BadRequest, etc.) se re-lanzan tal cual
        throw error;
      }
    }

    // Safety net: no debería alcanzarse (el for siempre retorna o lanza)
    throw new ConflictException(
      'No fue posible asignar el horario.',
    );
  }

  /**
   * Lista horarios con filtrado por rol del usuario.
   *
   * - ADMIN / RECEPTIONIST: ve TODOS los horarios (where = {})
   * - TEACHER: solo ve horarios de los grupos que imparte
   * - STUDENT: ve todos los horarios (el filtrado por inscripción se hace
   *   a nivel de frontend o en el módulo de inscripciones)
   *
   * Ordenamiento: por día de la semana (lunes, martes, ...) y luego
   * por hora de inicio (ascendente). Esto produce un "calendario"
   * natural: lunes 08:00, lunes 10:00, martes 08:00, etc.
   *
   * @param role Rol del usuario autenticado
   * @param userId ID del usuario autenticado
   */
  async findAll(role: string, userId: string) {
    // Construcción del filtro "where" según el rol:
    // - TEACHER: solo horarios de grupos donde teacher.userId = userId
    // - Otros roles: sin filtro (ven todos)
    const where =
      role === 'TEACHER'
        ? {
            group: {
              teacher: {
                userId,  // Filtra por el userId del docente (relación Group → Teacher → User)
              },
            },
          }
        : {};  // Sin filtro: todos los horarios

    // Busca los horarios con las relaciones necesarias para la respuesta
    return this.prisma.schedule.findMany({
      where,
      // Ordenamiento por día (enum: MONDAY < TUESDAY < ...) y hora de inicio
      orderBy: [
        { day: 'asc' },       // Lunes primero, luego martes, etc.
        { startTime: 'asc' },  // Dentro de cada día, el más temprano primero
      ],
      include: {
        group: {
          include: {
            subject: true,  // Datos de la materia (nombre, código, créditos)
            teacher: {
              include: {
                user: {
                  select: {
                    firstName: true,
                    lastName: true,
                  },
                },
              },
            },
            academicPeriod: true,  // Periodo al que pertenece el grupo
          },
        },
      },
    });
  }

  /**
   * Consulta los horarios de un grupo específico con verificación de acceso.
   *
   * Reglas de acceso:
   * - ADMIN / RECEPTIONIST: puede ver horarios de cualquier grupo
   * - TEACHER: solo puede ver horarios de grupos que imparte
   * - STUDENT: puede ver horarios de cualquier grupo (necesita ver horarios
   *   de grupos disponibles para inscribirse)
   *
   * @param groupId ID del grupo cuyos horarios se consultan
   * @param role    Rol del usuario autenticado
   * @param userId  ID del usuario autenticado
   */
  async findByGroup(
    groupId: string,
    role: string,
    userId: string,
  ) {
    // Busca el grupo mínimo (solo lo necesario para verificar acceso)
    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
      select: {
        id: true,
        teacher: {
          select: {
            userId: true,  // Para comparar con el userId del usuario autenticado
          },
        },
      },
    });

    // Si no existe el grupo, se responde 404
    if (!group) {
      throw new NotFoundException(
        'No se encontró el grupo.',
      );
    }

    // === VERIFICACIÓN DE ACCESO PARA DOCENTES ===
    //
    // Si el usuario es TEACHER, verifica que el grupo le pertenezca.
    // Se compara group.teacher.userId con el userId del usuario autenticado.
    // Si es un docente diferente, se responde 403.
    if (
      role === 'TEACHER' &&
      group.teacher.userId !== userId
    ) {
      throw new ForbiddenException(
        'No tienes permiso para consultar los horarios de este grupo.',
      );
    }

    // Retorna los horarios del grupo ordenados por día y hora
    return this.prisma.schedule.findMany({
      where: { groupId },
      orderBy: [
        { day: 'asc' },
        { startTime: 'asc' },
      ],
    });
  }

  /**
   * Convierte HH:mm a minutos desde medianoche para comparar horarios.
   *
   * Ejemplo: "09:30" → 9*60 + 30 = 570 minutos.
   * Se usa en la detección de cruces de horario (overlaps).
   *
   * @throws BadRequestException si el formato no es HH:mm válido
   */
  private toMinutes(time: string): number {
    // Validación con regex: acepta solo formato HH:mm donde:
    // - HH: 00 a 23 (no acepta "25:00" ni "9:30" sin cero a la izquierda)
    // - mm: 00 a 59
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      throw new BadRequestException(
        `La hora "${time}" no tiene un formato válido. Utiliza HH:mm.`,
      );
    }

    // Divide "09:30" en [9, 30] y convierte a minutos totales desde medianoche
    const [hours, minutes] = time.split(':').map(Number);

    return hours * 60 + minutes;
  }

  /**
   * Detecta si dos intervalos de tiempo se solapan (overlap).
   *
   * Algoritmo:
   * Dos intervalos [A_start, A_end) y [B_start, B_end) se solapan
   * si y solo si: A_start < B_end AND B_start < A_end
   *
   * Ejemplos:
   *   A: 08:00-09:30 (480-570)
   *   B: 09:00-10:30 (540-630)
   *   480 < 630 (true) AND 540 < 570 (true) → SE SOLAPAN ✓
   *
   *   A: 08:00-09:30 (480-570)
   *   B: 09:30-11:00 (570-660)
   *   480 < 660 (true) AND 570 < 570 (FALSE) → NO SE SOLAPAN (se tocan pero no se cruzan)
   *
   *   A: 08:00-09:30 (480-570)
   *   B: 10:00-11:00 (600-660)
   *   480 < 660 (true) AND 600 < 570 (FALSE) → NO SE SOLAPAN
   *
   * Nota: se usa estricto (<) en ambos lados, lo que significa que
   * dos horarios que se "tocan" (uno termina exactamente cuando empieza
   * el otro) NO se consideran en conflicto. Esto es intencional:
   * una clase que termina a las 09:30 y otra que empieza a las 09:30
   * no es un cruce (el profesor puede salir y el siguiente entrar).
   *
   * @param startA Inicio del intervalo A (en minutos)
   * @param endA   Fin del intervalo A (en minutos)
   * @param startB Inicio del intervalo B (en minutos)
   * @param endB   Fin del intervalo B (en minutos)
   * @returns true si se solapan, false si no
   */
  private overlaps(
    startA: number,
    endA: number,
    startB: number,
    endB: number,
  ): boolean {
    return startA < endB && startB < endA;
  }
}   
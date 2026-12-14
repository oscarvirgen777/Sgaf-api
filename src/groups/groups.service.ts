// Excepciones de NestJS para manejar errores de negocio:
// - ConflictException:  409 → conflicto de estado (duplicado, cruce de horario, serialización)
// - ForbiddenException: 403 → el usuario no tiene permiso para acceder al recurso
// - Injectable:         decorador que marca la clase como proveedor inyectable por NestJS
// - NotFoundException:  404 → el recurso solicitado no existe en la BD
import {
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
// DTO de validación para crear un grupo (name, capacity, subjectId, teacherId, academicPeriodId)
import { CreateGroupDto } from './dto/create-group.dto';

// Servicio con la lógica de negocio de grupos académicos.
//
// Un grupo es la instancia concreta de una materia impartida por un profesor
// en un periodo académico. Este servicio gestiona:
// - Creación de grupos (verificando materia, docente y periodo)
// - Reasignación de docente (con verificación de cruces de horario)
// - Listado y consulta con filtrado por rol del usuario
@Injectable()
export class GroupsService {
  // Inyección del cliente Prisma
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Bloqueo compartido con SchedulesService.
   * Protege los cambios de docente y la creación de horarios.
   *
   * Usa pg_advisory_xact_lock con hashtextextended y un salt específico
   * (824731909) que es COMPARTIDO con SchedulesService. Esto significa que:
   * - Si SchedulesService está creando/modificando horarios de un grupo,
   *   GroupsService no puede reasignar el docente simultáneamente (y viceversa).
   * - El salt 824731909 es diferente al de EnrollmentsService (824731908)
   *   y al de los crons de finanzas (824731905, 824731906), por lo que
   *   los locks no colisionan entre módulos.
   *
   * ¿Por qué "MATERIALIZED"?
   * Sin MATERIALIZED, el optimizador de PostgreSQL podría reordenar o
   * eliminar la CTE si no se usa su resultado. MATERIALIZED fuerza que
   * la CTE se evalúe como tabla temporal real, garantizando que el lock
   * se adquiera antes de continuar.
   *
   * @param tx       Cliente de transacción (no el prisma global)
   * @param resource String que identifica el recurso (ej. "group:abc-123")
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
    // El SELECT 1 es irrelevante: lo que importa es que la CTE se ejecute
    // y el lock se adquiera. Se libera automáticamente al terminar la transacción.
  }

  /**
   * Crea un nuevo grupo académico.
   *
   * Verificaciones:
   * 1. La materia existe
   * 2. El docente existe y está activo
   * 3. El periodo académico existe
   * 4. No hay otro grupo con el mismo nombre en el mismo periodo
   */
  async create(dto: CreateGroupDto) {
    // === RESOLUCIÓN PARALELA DE REFERENCIAS ===
    //
    // Se usan las TRES consultas en paralelo con Promise.all porque son
    // independientes entre sí (no depende una de otra). Esto reduce la
    // latencia de 3 round-trips secuenciales a 1 round-trip paralelo.
    //
    // Si alguna de las tres no existe, se lanza NotFoundException con
    // un mensaje específico para cada caso.
    const [subject, teacher, period] = await Promise.all([
      // Busca la materia por su ID
      this.prisma.subject.findUnique({
        where: { id: dto.subjectId },
      }),
      // Busca al docente por su ID, incluyendo su User para verificar el status
      this.prisma.teacher.findUnique({
        where: { id: dto.teacherId },
        include: { user: true },
      }),
      // Busca el periodo académico por su ID
      this.prisma.academicPeriod.findUnique({
        where: { id: dto.academicPeriodId },
      }),
    ]);

    // Si la materia no existe, se responde 404
    if (!subject) {
      throw new NotFoundException(
        'La materia indicada no existe.',
      );
    }

    // Si el docente no existe O su cuenta no está activa, se responde 404.
    // Se usa 404 (no 403) porque desde la perspectiva del admin,
    // un docente inactivo "no existe" como opción válida para asignar.
    // No se revela que existe pero está inactivo (evita enumeración).
    if (!teacher || teacher.user.status !== 'ACTIVE') {
      throw new NotFoundException(
        'El docente no existe o su cuenta no está activa.',
      );
    }

    // Si el periodo no existe, se responde 404
    if (!period) {
      throw new NotFoundException(
        'El período académico no existe.',
      );
    }

    // === VERIFICACIÓN DE DUPLICIDAD DE NOMBRE ===
    //
    // Un grupo no puede tener el mismo nombre que otro grupo del MISMO periodo.
    // Se permite "MAT-101-A" en 2026-2027 y "MAT-101-A" en 2027-2028
    // (son periodos diferentes).
    //
    // mode: 'insensitive' → la búsqueda no distingue mayúsculas:
    // "mat-101-a" y "MAT-101-A" se consideran el mismo nombre.
    const existingGroup = await this.prisma.group.findFirst({
      where: {
        name: {
          equals: dto.name.trim(),
          mode: 'insensitive',
        },
        academicPeriodId: dto.academicPeriodId,  // Solo compara en el mismo periodo
      },
    });

    if (existingGroup) {
      throw new ConflictException(
        'Ya existe un grupo con ese nombre en el período.',
      );
    }

    // === CREAR EL GRUPO ===
    //
    // Se crea con include para devolver la respuesta completa sin
    // necesidad de una segunda query.
    const group = await this.prisma.group.create({
      data: {
        name: dto.name.trim(),
        capacity: dto.capacity,
        subjectId: dto.subjectId,
        teacherId: dto.teacherId,
        academicPeriodId: dto.academicPeriodId,
      },
      // Include con relaciones anidadas para la respuesta:
      include: {
        subject: true,  // Datos de la materia (nombre, créditos, costos)
        teacher: {
          include: {
            user: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
              },
            },
          },
        },
        academicPeriod: true,  // Datos del periodo (nombre, fechas, maxCredits)
        // _count: agrega un objeto con el conteo de relaciones.
        // Aquí se usa para saber cuántas inscripciones tiene el grupo
        // (inicialmente 0, pero el formato lo incluye para consistencia).
        _count: {
          select: { enrollments: true },
        },
      },
    });

    // Formatea la respuesta (convierte Decimals, calcula availableSeats)
    return this.formatGroup(group);
  }

  /**
   * Lista grupos académicos con filtrado por rol.
   *
   * - ADMIN / RECEPTIONIST: ve TODOS los grupos (where = {})
   * - TEACHER: solo ve los grupos que imparte (teacher.userId = su ID)
   * - STUDENT: ve todos los grupos (el filtrado por inscripción se hace
   *   a nivel de frontend o en el módulo de inscripciones)
   */
  async findAll(role: string, userId: string) {
    // Construcción del filtro "where" según el rol:
    // - TEACHER: solo grupos donde teacher.userId = userId del docente
    // - Otros roles: sin filtro (ven todos)
    //
    // Nota: para STUDENT, se podría filtrar por inscripciones activas,
    // pero se optó por devolver todos los grupos y dejar al frontend
    // mostrar solo los relevantes (el estudiante necesita ver grupos
    // disponibles para inscribirse, no solo los que ya tiene).
    const where =
      role === 'TEACHER'
        ? {
            teacher: {
              userId,  // Filtra por el userId del docente (relación Teacher → User)
            },
          }
        : {};  // Sin filtro: todos los grupos

    // Busca los grupos con todas las relaciones necesarias para la respuesta
    const groups = await this.prisma.group.findMany({
      where,
      orderBy: {
        createdAt: 'desc',  // Más recientes primero
      },
      include: {
        subject: true,
        teacher: {
          include: {
            user: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
                status: true,  // Se incluye el status para que el frontend
                                // pueda mostrar un badge si el docente está inactivo
              },
            },
          },
        },
        academicPeriod: true,
        _count: {
          select: { enrollments: true },  // Cuántos estudiantes están inscritos
        },
      },
    });

    // Formatea cada grupo (convierte Decimals, calcula availableSeats)
    return groups.map((group) => this.formatGroup(group));
  }

  /**
   * Consulta un grupo específico por ID con verificación de acceso.
   *
   * Reglas de acceso:
   * - ADMIN / RECEPTIONIST: puede ver cualquier grupo
   * - TEACHER: solo puede ver grupos que imparte (teacher.userId = su ID)
   * - STUDENT: puede ver cualquier grupo (necesita ver grupos disponibles)
   */
  async findOne(id: string, role: string, userId: string) {
    // Busca el grupo con todas sus relaciones
    const group = await this.prisma.group.findUnique({
      where: { id },
      include: {
        subject: true,
        teacher: {
          include: {
            user: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
                status: true,
              },
            },
          },
        },
        academicPeriod: true,
        _count: {
          select: { enrollments: true },
        },
      },
    });

    // Si no existe, se responde 404
    if (!group) {
      throw new NotFoundException(
        'No se encontró el grupo.',
      );
    }

    // === VERIFICACIÓN DE ACCESO PARA DOCENTES ===
    //
    // Si el usuario es TEACHER, verifica que el grupo le pertenezca.
    // Se compara group.teacher.userId con el userId del usuario autenticado.
    //
    // Nota: group.teacher.userId es el userId del docente actual del grupo.
    // Si el usuario autenticado es un docente DIFERENTE, se responde 403.
    if (role === 'TEACHER' && group.teacher.userId !== userId) {
      throw new ForbiddenException(
        'No tienes permiso para consultar este grupo.',
      );
    }

    return this.formatGroup(group);
  }

  /**
   * Reasigna el docente responsable de un grupo.
   *
   * Verificaciones:
   * 1. El grupo existe
   * 2. El nuevo docente existe y está activo
   * 3. El grupo no está YA asignado a ese docente (no-op)
   * 4. No hay cruces de horario entre el grupo y los otros grupos del nuevo docente
   *
   * Usa transacción SERIALIZABLE + advisory locks + retry para proteger
   * contra condiciones de carrera (ej. dos admins reasignando al mismo
   * tiempo o un admin reasignando mientras se crean horarios).
   */
  async reassignTeacher(groupId: string, teacherId: string) {
    // Máximo de reintentos ante conflictos de serialización
    const maxRetries = 3;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            // ============================================================
            // PASO 1: Bloquear el grupo
            // ============================================================
            // Impide que otra transacción (ej. SchedulesService creando
            // horarios, o otro reassignTeacher) modifique este grupo
            // simultáneamente.
            await this.lockResource(
              tx,
              `group:${groupId}`,
            );

            // Busca el grupo con sus horarios (necesarios para verificar cruces)
            const group = await tx.group.findUnique({
              where: { id: groupId },
              include: {
                schedules: true,  // Horarios actuales del grupo
              },
            });

            if (!group) {
              throw new NotFoundException(
                'No se encontró el grupo.',
              );
            }

            // ============================================================
            // PASO 2: Bloquear al nuevo docente
            // ============================================================
            // Impide que se reasigne el MISMO docente a dos grupos
            // simultáneamente sin verificar cruces entre ambos.
            await this.lockResource(
              tx,
              `teacher:${teacherId}`,
            );

            // ============================================================
            // PASO 3: Consultar al nuevo docente
            // ============================================================
            const teacher = await tx.teacher.findUnique({
              where: { id: teacherId },
              include: {
                user: true,  // Para verificar el status
              },
            });

            // Si no existe o no está activo, se rechaza
            if (!teacher || teacher.user.status !== 'ACTIVE') {
              throw new NotFoundException(
                'El docente no existe o su cuenta no está activa.',
              );
            }

            // Si el grupo YA está asignado a este docente, es un no-op.
            // Se responde 409 para que el frontend sepa que no hizo nada.
            if (group.teacherId === teacherId) {
              throw new ConflictException(
                'El grupo ya está asignado a este docente.',
              );
            }

            // ============================================================
            // PASO 4: Consultar los horarios de los OTROS grupos del nuevo docente
            // ============================================================
            //
            // Se buscan los horarios de todos los grupos que YA imparte
            // el nuevo docente (excluyendo el grupo que se está reasignando).
            //
            // where: {
            //   group: {
            //     teacherId,          // Grupos de ESTE docente
            //     id: { not: groupId } // Excluyendo el grupo en reasignación
            //   }
            // }
            //
            // Esto es necesario para detectar cruces: si el grupo "MAT-101-A"
            // tiene clase lunes 08:00-09:30 y el nuevo docente ya tiene
            // "FÍS-201-B" lunes 09:00-10:30, hay un cruce y se rechaza.
            const teacherSchedules = await tx.schedule.findMany({
              where: {
                group: {
                  teacherId,
                  id: { not: groupId },  // Excluye el grupo que se reasigna
                },
              },
              include: {
                group: {
                  select: {
                    id: true,
                    name: true,  // Para el mensaje de error
                  },
                },
              },
            });

            // ============================================================
            // PASO 5: Validar cruces de horario
            // ============================================================
            //
            // Algoritmo de detección de solapamiento (overlap):
            // Dos intervalos [A_start, A_end) y [B_start, B_end) se solapan
            // si y solo si: A_start < B_end AND B_start < A_end
            //
            // Se compara CADA horario del grupo en reasignación contra
            // CADA horario de los otros grupos del nuevo docente,
            // pero solo si son el MISMO día de la semana.
            for (const currentSchedule of group.schedules) {
              for (const teacherSchedule of teacherSchedules) {
                // Solo se comparan horarios del MISMO día
                if (
                  currentSchedule.day !== teacherSchedule.day
                ) {
                  continue;
                }

                // Convierte HH:mm a minutos desde medianoche
                const currentStart = this.toMinutes(
                  currentSchedule.startTime,
                );

                const currentEnd = this.toMinutes(
                  currentSchedule.endTime,
                );

                const otherStart = this.toMinutes(
                  teacherSchedule.startTime,
                );

                const otherEnd = this.toMinutes(
                  teacherSchedule.endTime,
                );

                // Detección de solapamiento
                const overlaps =
                  currentStart < otherEnd &&
                  otherStart < currentEnd;

                if (overlaps) {
                  // Se especifica el nombre del grupo que causa el cruce
                  // para que el admin sepa qué grupo mover o reasignar
                  throw new ConflictException(
                    `No se puede reasignar el grupo: el docente ya tiene el grupo ${teacherSchedule.group.name} en ese horario.`,
                  );
                }
              }
            }

            // ============================================================
            // PASO 6: Actualizar la asignación
            // ============================================================
            // Todo pasó: se actualiza el teacherId del grupo al nuevo docente.
            // Se usa include para devolver la respuesta completa con el
            // nuevo docente ya vinculado.
            const updatedGroup = await tx.group.update({
              where: { id: groupId },
              data: {
                teacherId,  // Solo cambia este campo
              },
              include: {
                subject: true,
                teacher: {
                  include: {
                    user: {
                      select: {
                        id: true,
                        firstName: true,
                        lastName: true,
                        email: true,
                        status: true,
                      },
                    },
                  },
                },
                academicPeriod: true,
                _count: {
                  select: {
                    enrollments: true,
                  },
                },
              },
            });

            return this.formatGroup(updatedGroup);
          },
          // ============================================================
          // NIVEL DE AISLAMIENTO: SERIALIZABLE
          // ============================================================
          // Garantiza que la reasignación sea atómica respecto a otras
          // operaciones sobre el mismo grupo o docente. Si hay conflicto,
          // PostgreSQL aborta una transacción (P2034) y se reintenta.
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
            'No fue posible reasignar el docente debido a operaciones simultáneas. Intenta nuevamente.',
          );
        }

        // Otros errores (NotFound, Conflict, etc.) se re-lanzan tal cual
        throw error;
      }
    }

    // Safety net: no debería alcanzarse (el for siempre retorna o lanza)
    throw new ConflictException(
      'No fue posible reasignar el docente.',
    );
  }

  /**
   * Convierte HH:mm a minutos desde medianoche para comparar horarios.
   *
   * Ejemplo: "09:30" → 9*60 + 30 = 570 minutos.
   * Se usa en la detección de cruces de horario (reassignTeacher).
   *
   * @throws ConflictException si el formato no es HH:mm válido
   */
  private toMinutes(time: string): number {
    // Validación con regex: acepta solo formato HH:mm donde:
    // - HH: 00 a 23
    // - mm: 00 a 59
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      throw new ConflictException(
        `El horario ${time} tiene un formato inválido.`,
      );
    }

    // Divide "09:30" en [9, 30] y convierte a minutos totales
    const [hours, minutes] = time.split(':').map(Number);

    return hours * 60 + minutes;
  }

  /**
   * Formatea un grupo para la respuesta HTTP.
   *
   * Transformaciones:
   * 1. Convierte Decimal → number en enrollmentCost y monthlyCost
   *    (Prisma devuelve Decimal como objeto, no serializable a JSON directamente)
   * 2. Calcula enrolledStudents (conteo de inscripciones)
   * 3. Calcula availableSeats (capacidad - inscritos, nunca negativo)
   * 4. Elimina el campo _count interno (no es necesario en la respuesta)
   *
   * @param group Objeto crudo de Prisma con relaciones incluidas
   */
  private formatGroup(group: any) {
    return {
      ...group,  // Esprea todos los campos del grupo (id, name, capacity, etc.)
      // Sobrescribe subject para convertir los Decimals a number
      subject: {
        ...group.subject,
        // Decimal(10,2) → number para serialización JSON
        enrollmentCost: Number(
          group.subject.enrollmentCost,
        ),
        monthlyCost: Number(
          group.subject.monthlyCost,
        ),
      },
      // Número de estudiantes inscritos (del _count de Prisma)
      enrolledStudents: group._count.enrollments,
      // Lugares disponibles: capacidad - inscritos.
      // Math.max(0, ...) evita valores negativos si por algún bug
      // se inscribieron más estudiantes de la capacidad.
      availableSeats: Math.max(
        0,
        group.capacity - group._count.enrollments,
      ),
    };
  }
}   
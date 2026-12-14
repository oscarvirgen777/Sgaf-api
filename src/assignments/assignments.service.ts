// Excepciones de NestJS para manejar errores de negocio con códigos HTTP específicos:
// - BadRequestException:  400 → los datos enviados son inválidos
// - ConflictException:    409 → hay un conflicto con el estado actual (duplicado, ya calificado, etc.)
// - ForbiddenException:   403 → el usuario está autenticado pero no tiene permiso para esta acción
// - Injectable:           decorador que marca la clase como proveedor inyectable por NestJS
// - NotFoundException:    404 → el recurso solicitado no existe en la base de datos
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

// Prisma: se importa el namespace para acceder a errores específicos del cliente
// (ej. PrismaClientKnownRequestError con código P2002 = violación de unique constraint)
import { Prisma } from '../generated/prisma/client';
// Servicio de Prisma: wrapper del PrismaClient que se inyecta en todo el proyecto
import { PrismaService } from '../prisma/prisma.service';

// DTOs de validación (el body ya viene validado por ValidationPipe antes de llegar aquí)
import { CreateAssignmentDto } from './dto/create-assignment.dto';
import { SubmitAssignmentDto } from './dto/submit-assignment.dto';
import { GradeSubmissionDto } from './dto/grade-submission.dto';

// Servicio con toda la lógica de negocio del LMS (Learning Management System)
// para actividades: crear, consultar, entregar y calificar
@Injectable()
export class AssignmentsService {
  // Inyección del cliente Prisma para ejecutar consultas a la base de datos
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Publica una actividad en un grupo del docente.
   * Verifica que el usuario sea docente activo y que el grupo sea suyo.
   */
  async create(
    userId: string,       // ID del usuario autenticado (extraído del JWT por el guard)
    groupId: string,      // ID del grupo donde se va a publicar la actividad
    dto: CreateAssignmentDto,  // Datos validados: title, instructions, dueDate
  ) {
    // Busca el perfil de docente por el userId (relación 1:1 User → Teacher)
    // include: { user: { select: { status: true } } } → también trae el estado de la cuenta
    const teacher = await this.prisma.teacher.findUnique({
      where: {
        userId,  // El campo userId en Teacher es @unique, por eso se puede usar findUnique
      },
      include: {
        user: {
          select: {
            status: true,  // Solo necesita el status, no toda la tabla User
          },
        },
      },
    });

    // Si no existe el perfil de docente, el usuario no puede crear actividades
    if (!teacher) {
      throw new ForbiddenException(
        'La cuenta no tiene un perfil de docente.',
      );
    }

    // Aun siendo docente, si su cuenta está suspendida o inactiva no puede operar
    if (teacher.user.status !== 'ACTIVE') {
      throw new ForbiddenException(
        'La cuenta del docente no está activa.',
      );
    }

    // Verifica que el grupo exista Y que pertenezca a este docente.
    // Esto impide que un profesor publique en el grupo de otro profesor.
    const group = await this.prisma.group.findFirst({
      where: {
        id: groupId,
        teacherId: teacher.id,  // Filtro adicional: solo grupos de ESTE docente
      },
    });

    if (!group) {
      // Si no existe o no es suyo, el mensaje es el mismo para no revelar
      // si el grupo existe (evita enumeración de IDs)
      throw new ForbiddenException(
        'Solo puedes publicar actividades en tus propios grupos.',
      );
    }

    // Limpia espacios sobrantes del inicio y fin (defensa en profundidad;
    // el DTO ya hace trim, pero por si se agrega este servicio sin el pipe)
    const title = dto.title.trim();
    const instructions = dto.instructions.trim();

    // Doble validación: aunque el DTO ya verifica IsNotEmpty, aquí se
    // asegura que no sea solo espacios en blanco
    if (!title || !instructions) {
      throw new BadRequestException(
        'El título y las instrucciones son obligatorios.',
      );
    }

    // Convierte el string ISO a objeto Date
    const dueDate = new Date(dto.dueDate);

    // Validación: la fecha debe ser válida (no NaN) y estar en el futuro.
    // No tiene sentido crear una actividad cuya fecha límite ya pasó.
    if (
      Number.isNaN(dueDate.getTime()) ||  // NaN = fecha inválida
      dueDate.getTime() <= Date.now()     // debe ser estrictamente posterior a ahora
    ) {
      throw new BadRequestException(
        'La fecha límite debe ser posterior a la fecha actual.',
      );
    }

    // Crea la actividad en la base de datos
    return this.prisma.assignment.create({
      data: {
        groupId,
        title,
        instructions,
        dueDate,
      },
      // select: define exactamente qué campos devolver en la respuesta
      // (evita devolver campos internos que no son necesarios)
      select: {
        id: true,
        title: true,
        instructions: true,
        dueDate: true,
        createdAt: true,
        // Incluye información básica del grupo para contexto en la respuesta
        group: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });
  }

  /**
   * Consulta las actividades de un grupo.
   * El docente solo puede consultar sus grupos.
   * El estudiante debe tener inscripción activa en el grupo.
   */
  async findByGroup(groupId: string, userId: string) {
    // Busca si el usuario tiene perfil de estudiante
    const student = await this.prisma.student.findUnique({
      where: {
        userId,
      },
    });

    // Busca si el usuario tiene perfil de docente (con su estado)
    const teacher = await this.prisma.teacher.findUnique({
      where: {
        userId,
      },
      include: {
        user: {
          select: {
            status: true,
          },
        },
      },
    });

    // Si no es ni estudiante ni docente, no tiene acceso
    // (un ADMIN o RECEPTIONIST no debería llegar aquí por @Roles,
    //  pero esta es una segunda capa de seguridad)
    if (!student && !teacher) {
      throw new ForbiddenException(
        'No tienes un perfil académico válido.',
      );
    }

    // Verifica que el grupo exista
    const group = await this.prisma.group.findUnique({
      where: {
        id: groupId,
      },
    });

    if (!group) {
      throw new NotFoundException(
        'No se encontró el grupo.',
      );
    }

    // === VALIDACIÓN PARA ESTUDIANTE ===
    // Si el usuario es estudiante, debe estar inscrito ACTIVAMENTE en el grupo
    if (student) {
      const enrollment = await this.prisma.enrollment.findFirst({
        where: {
          studentId: student.id,
          groupId,
          status: 'ACTIVE',  // Solo inscripciones activas dan acceso
        },
      });

      if (!enrollment) {
        throw new ForbiddenException(
          'No estás inscrito en este grupo.',
        );
      }
    }

    // === VALIDACIÓN PARA DOCENTE ===
    // Si el usuario es docente, debe ser EL responsable del grupo
    if (teacher) {
      // Primero verifica que su cuenta esté activa
      if (teacher.user.status !== 'ACTIVE') {
        throw new ForbiddenException(
          'La cuenta del docente no está activa.',
        );
      }

      // Luego verifica que el grupo le pertenezca
      if (group.teacherId !== teacher.id) {
        throw new ForbiddenException(
          'No eres el docente responsable de este grupo.',
        );
      }
    }

    // Retorna todas las actividades del grupo ordenadas por fecha límite (ascendente)
    // Las más urgentes aparecen primero
    return this.prisma.assignment.findMany({
      where: {
        groupId,
      },
      orderBy: {
        dueDate: 'asc',  // Ascendente: la fecha más cercana primero
      },
      select: {
        id: true,
        title: true,
        instructions: true,
        dueDate: true,
        createdAt: true,
      },
    });
  }

  /**
   * Entrega una actividad.
   * Verifica: cuenta activa, inscripción vigente, sin adeudos vencidos,
   * y que la fecha límite no haya pasado.
   */
  async submit(
    userId: string,
    assignmentId: string,
    dto: SubmitAssignmentDto,
  ) {
    // Limpia los campos opcionales (si son undefined o solo espacios, quedan null)
    const content = dto.content?.trim();   // ?. evita error si content es undefined
    const fileUrl = dto.fileUrl?.trim();

    // Al menos uno de los dos campos debe tener valor.
    // (En el DTO ambos son opcionales, pero la lógica de negocio exige al menos uno)
    if (!content && !fileUrl) {
      throw new BadRequestException(
        'Debes proporcionar contenido o una URL de archivo.',
      );
    }

    // Busca el perfil de estudiante con su estado de cuenta
    const student = await this.prisma.student.findUnique({
      where: {
        userId,
      },
      include: {
        user: {
          select: {
            status: true,
          },
        },
      },
    });

    // Si no tiene perfil de estudiante, no puede entregar
    if (!student) {
      throw new ForbiddenException(
        'No tienes un perfil de estudiante.',
      );
    }

    // La cuenta debe estar activa (no suspendida por deudas ni administrativamente)
    if (student.user.status !== 'ACTIVE') {
      throw new ForbiddenException(
        'Tu cuenta no está activa.',
      );
    }

    // Busca la actividad a la que se va a entregar
    const assignment = await this.prisma.assignment.findUnique({
      where: {
        id: assignmentId,
      },
    });

    if (!assignment) {
      throw new NotFoundException(
        'No se encontró la actividad.',
      );
    }

    // Verifica que la fecha límite aún no haya pasado.
    // Se usa ConflictException (409) en vez de BadRequest (400)
    // porque los datos enviados son válidos, pero el estado del recurso
    // (la actividad) ya no permite la acción.
    if (assignment.dueDate.getTime() <= Date.now()) {
      throw new ConflictException(
        'El plazo de entrega de esta actividad ya terminó.',
      );
    }

    // Verifica que el estudiante esté inscrito ACTIVAMENTE en el grupo de la actividad
    const enrollment = await this.prisma.enrollment.findFirst({
      where: {
        studentId: student.id,
        groupId: assignment.groupId,  // El grupo al que pertenece la actividad
        status: 'ACTIVE',
      },
    });

    if (!enrollment) {
      throw new ForbiddenException(
        'No estás inscrito en el grupo de esta actividad.',
      );
    }

    // === BLOQUEO POR ADEUDOS ===
    // Si el estudiante tiene al menos una obligación en estado OVERDUE (vencida),
    // no puede entregar actividades hasta que regularice su situación financiera.
    // Esto es una regla de negocio del sistema académico.
    const overdueDebt = await this.prisma.obligation.findFirst({
      where: {
        studentId: student.id,
        status: 'OVERDUE',
      },
      select: {
        id: true,  // Solo necesita saber si existe, no los datos completos
      },
    });

    if (overdueDebt) {
      throw new ForbiddenException(
        'Tienes adeudos vencidos y no puedes entregar actividades.',
      );
    }

    // Intenta crear la entrega en la base de datos
    try {
      return await this.prisma.submission.create({
        data: {
          assignmentId,
          studentId: student.id,
          content: content || null,   // Si es undefined o vacío, se guarda null
          fileUrl: fileUrl || null,
        },
        // Campos a devolver en la respuesta
        select: {
          id: true,
          content: true,
          fileUrl: true,
          grade: true,         // Será null (aún no calificada)
          submittedAt: true,
          assignment: {
            select: {
              id: true,
              title: true,
              dueDate: true,
            },
          },
        },
      });
    } catch (error) {
      // Manejo de error específico de Prisma:
      // P2002 = violación de constraint de unicidad.
      // En este caso, el schema tiene @@unique([assignmentId, studentId]) en Submission,
      // lo que impide entregar dos veces la misma actividad.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'Ya entregaste esta actividad.',
        );
      }

      // Si es otro tipo de error (conexión caída, etc.), se re-lanza para que
      // el handler global de errores de NestJS lo procese
      throw error;
    }
  }

  /**
   * Consulta exclusivamente las entregas del estudiante autenticado.
   * Incluye el estado de evaluación (PENDING o GRADED) calculado en el fly.
   */
  async findMySubmissions(userId: string) {
    // Verifica que el usuario tenga perfil de estudiante
    const student = await this.prisma.student.findUnique({
      where: {
        userId,
      },
      select: {
        id: true,  // Solo necesita el ID para filtrar
      },
    });

    if (!student) {
      throw new ForbiddenException(
        'No tienes un perfil de estudiante.',
      );
    }

    // Busca todas las entregas del estudiante, ordenadas por fecha (más recientes primero)
    const submissions = await this.prisma.submission.findMany({
      where: {
        studentId: student.id,
      },
      orderBy: {
        submittedAt: 'desc',  // Descendente: lo más nuevo primero
      },
      // select con relaciones anidadas:
      // submission → assignment → group → subject
      // Esto permite mostrar en el frontend: "Tarea X de Matemáticas I (MAT-101)"
      select: {
        id: true,
        content: true,
        fileUrl: true,
        grade: true,
        submittedAt: true,
        assignment: {
          select: {
            id: true,
            title: true,
            instructions: true,
            dueDate: true,
            group: {
              select: {
                name: true,
                subject: {
                  select: {
                    name: true,
                    code: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    // Transforma el resultado para agregar campos calculados:
    // - grade: Prisma devuelve Decimal como objeto, se convierte a number para JSON
    // - evaluationStatus: campo derivado que indica si ya fue calificada
    return submissions.map((submission) => ({
      ...submission,
      grade:
        submission.grade === null
          ? null
          : Number(submission.grade),  // Decimal → number para serialización JSON
      evaluationStatus:
        submission.grade === null
          ? 'PENDING'   // Aún no ha sido calificada por el docente
          : 'GRADED',   // Ya tiene calificación
    }));
  }

  /**
   * Califica una entrega.
   * Solo el docente responsable del grupo puede hacerlo.
   * Usa updateMany con condición grade: null como mecanismo de "optimistic locking":
   * si dos profesores intentan calificar la misma entrega al mismo tiempo,
   * solo el primero logra actualizar (count = 1) y el segundo recibe count = 0.
   */
  async grade(
    userId: string,
    submissionId: string,
    dto: GradeSubmissionDto,
  ) {
    // Busca el perfil de docente del usuario autenticado
    const teacher = await this.prisma.teacher.findUnique({
      where: {
        userId,
      },
      include: {
        user: {
          select: {
            status: true,
          },
        },
      },
    });

    if (!teacher) {
      throw new ForbiddenException(
        'No tienes un perfil de docente.',
      );
    }

    // La cuenta debe estar activa
    if (teacher.user.status !== 'ACTIVE') {
      throw new ForbiddenException(
        'La cuenta del docente no está activa.',
      );
    }

    // Busca la entrega con su relación a la actividad y al grupo
    const submission = await this.prisma.submission.findUnique({
      where: {
        id: submissionId,
      },
      include: {
        assignment: {
          include: {
            group: true,  // Necesita el grupo para verificar teacherId
          },
        },
      },
    });

    if (!submission) {
      throw new NotFoundException(
        'No se encontró la entrega.',
      );
    }

    // Verifica que el docente sea el responsable del grupo donde está la actividad
    if (
      submission.assignment.group.teacherId !== teacher.id
    ) {
      throw new ForbiddenException(
        'Solo el docente responsable puede calificar esta entrega.',
      );
    }

    // Verificación previa: si ya tiene calificación, no se puede modificar.
    // (La lógica de negocio dice que una calificación es inmutable una vez asignada)
    if (submission.grade !== null) {
      throw new ConflictException(
        'Esta entrega ya fue calificada.',
      );
    }

    // === ACTUALIZACIÓN ATÓMICA (Optimistic Locking) ===
    // updateMany con la condición "grade: null" actúa como un candado:
    // - Si grade sigue siendo null → se actualiza (count = 1)
    // - Si otro proceso ya la calificó → no coincide la condición (count = 0)
    // Esto evita condiciones de carrera sin necesidad de transacciones pesadas.
    const updated = await this.prisma.submission.updateMany({
      where: {
        id: submissionId,
        grade: null,  // Solo actualiza si AÚN no tiene calificación
      },
      data: {
        grade: dto.grade,
      },
    });

    // Si count no es 1, significa que otro proceso calificó entre la
    // verificación previa y esta actualización (condición de carrera)
    if (updated.count !== 1) {
      throw new ConflictException(
        'La entrega ya fue calificada por otro proceso.',
      );
    }

    // Recupera los datos completos de la entrega ya calificada para la respuesta
    const result = await this.prisma.submission.findUnique({
      where: {
        id: submissionId,
      },
      select: {
        id: true,
        grade: true,
        submittedAt: true,
        assignment: {
          select: {
            title: true,
            group: {
              select: {
                name: true,
              },
            },
          },
        },
        // Incluye datos del estudiante para mostrar en la respuesta
        // (útil para el profesor confirmar a quién calificó)
        student: {
          select: {
            enrollmentCode: true,  // Código de matrícula
            user: {
              select: {
                firstName: true,
                lastName: true,
              },
            },
          },
        },
      },
    });

    // Caso extremo: la fila fue eliminada entre la actualización y esta lectura
    if (!result) {
      throw new NotFoundException(
        'No se encontró la entrega después de calificarla.',
      );
    }

    // Respuesta final con mensaje de confirmación y datos de la entrega
    return {
      message: 'Entrega calificada correctamente.',
      submission: {
        ...result,
        grade:
          result.grade === null
            ? null
            : Number(result.grade),  // Decimal → number para JSON
      },
    };
  }
}   
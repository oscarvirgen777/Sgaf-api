
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

import { CreateAssignmentDto } from './dto/create-assignment.dto';
import { SubmitAssignmentDto } from './dto/submit-assignment.dto';
import { GradeSubmissionDto } from './dto/grade-submission.dto';

@Injectable()
export class AssignmentsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Publica una actividad en un grupo del docente.
   */
  async create(
    userId: string,
    groupId: string,
    dto: CreateAssignmentDto,
  ) {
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
        'La cuenta no tiene un perfil de docente.',
      );
    }

    if (teacher.user.status !== 'ACTIVE') {
      throw new ForbiddenException(
        'La cuenta del docente no está activa.',
      );
    }

    const group = await this.prisma.group.findFirst({
      where: {
        id: groupId,
        teacherId: teacher.id,
      },
    });

    if (!group) {
      throw new ForbiddenException(
        'Solo puedes publicar actividades en tus propios grupos.',
      );
    }

    const title = dto.title.trim();
    const instructions = dto.instructions.trim();

    if (!title || !instructions) {
      throw new BadRequestException(
        'El título y las instrucciones son obligatorios.',
      );
    }

    const dueDate = new Date(dto.dueDate);

    if (
      Number.isNaN(dueDate.getTime()) ||
      dueDate.getTime() <= Date.now()
    ) {
      throw new BadRequestException(
        'La fecha límite debe ser posterior a la fecha actual.',
      );
    }

    return this.prisma.assignment.create({
      data: {
        groupId,
        title,
        instructions,
        dueDate,
      },
      select: {
        id: true,
        title: true,
        instructions: true,
        dueDate: true,
        createdAt: true,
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
   * El estudiante debe tener inscripción activa.
   */
  async findByGroup(groupId: string, userId: string) {
    const student = await this.prisma.student.findUnique({
      where: {
        userId,
      },
    });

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

    if (!student && !teacher) {
      throw new ForbiddenException(
        'No tienes un perfil académico válido.',
      );
    }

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

    if (student) {
      const enrollment = await this.prisma.enrollment.findFirst({
        where: {
          studentId: student.id,
          groupId,
          status: 'ACTIVE',
        },
      });

      if (!enrollment) {
        throw new ForbiddenException(
          'No estás inscrito en este grupo.',
        );
      }
    }

    if (teacher) {
      if (teacher.user.status !== 'ACTIVE') {
        throw new ForbiddenException(
          'La cuenta del docente no está activa.',
        );
      }

      if (group.teacherId !== teacher.id) {
        throw new ForbiddenException(
          'No eres el docente responsable de este grupo.',
        );
      }
    }

    return this.prisma.assignment.findMany({
      where: {
        groupId,
      },
      orderBy: {
        dueDate: 'asc',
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
   * Verifica cuenta activa, inscripción, adeudos y fecha límite.
   */
  async submit(
    userId: string,
    assignmentId: string,
    dto: SubmitAssignmentDto,
  ) {
    const content = dto.content?.trim();
    const fileUrl = dto.fileUrl?.trim();

    if (!content && !fileUrl) {
      throw new BadRequestException(
        'Debes proporcionar contenido o una URL de archivo.',
      );
    }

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

    if (!student) {
      throw new ForbiddenException(
        'No tienes un perfil de estudiante.',
      );
    }

    if (student.user.status !== 'ACTIVE') {
      throw new ForbiddenException(
        'Tu cuenta no está activa.',
      );
    }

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

    if (assignment.dueDate.getTime() <= Date.now()) {
      throw new ConflictException(
        'El plazo de entrega de esta actividad ya terminó.',
      );
    }

    const enrollment = await this.prisma.enrollment.findFirst({
      where: {
        studentId: student.id,
        groupId: assignment.groupId,
        status: 'ACTIVE',
      },
    });

    if (!enrollment) {
      throw new ForbiddenException(
        'No estás inscrito en el grupo de esta actividad.',
      );
    }

    const overdueDebt = await this.prisma.obligation.findFirst({
      where: {
        studentId: student.id,
        status: 'OVERDUE',
      },
      select: {
        id: true,
      },
    });

    if (overdueDebt) {
      throw new ForbiddenException(
        'Tienes adeudos vencidos y no puedes entregar actividades.',
      );
    }

    try {
      return await this.prisma.submission.create({
        data: {
          assignmentId,
          studentId: student.id,
          content: content || null,
          fileUrl: fileUrl || null,
        },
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
              dueDate: true,
            },
          },
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'Ya entregaste esta actividad.',
        );
      }

      throw error;
    }
  }

  /**
   * Consulta exclusivamente las entregas del estudiante autenticado.
   */
  async findMySubmissions(userId: string) {
    const student = await this.prisma.student.findUnique({
      where: {
        userId,
      },
      select: {
        id: true,
      },
    });

    if (!student) {
      throw new ForbiddenException(
        'No tienes un perfil de estudiante.',
      );
    }

    const submissions = await this.prisma.submission.findMany({
      where: {
        studentId: student.id,
      },
      orderBy: {
        submittedAt: 'desc',
      },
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

    return submissions.map((submission) => ({
      ...submission,
      grade:
        submission.grade === null
          ? null
          : Number(submission.grade),
      evaluationStatus:
        submission.grade === null
          ? 'PENDING'
          : 'GRADED',
    }));
  }

  /**
   * Califica una entrega.
   * Solo el docente responsable puede hacerlo.
   * La actualización es atómica para impedir
   * que una entrega reciba dos calificaciones simultáneas.
   */
  async grade(
    userId: string,
    submissionId: string,
    dto: GradeSubmissionDto,
  ) {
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

    if (teacher.user.status !== 'ACTIVE') {
      throw new ForbiddenException(
        'La cuenta del docente no está activa.',
      );
    }

    const submission = await this.prisma.submission.findUnique({
      where: {
        id: submissionId,
      },
      include: {
        assignment: {
          include: {
            group: true,
          },
        },
      },
    });

    if (!submission) {
      throw new NotFoundException(
        'No se encontró la entrega.',
      );
    }

    if (
      submission.assignment.group.teacherId !== teacher.id
    ) {
      throw new ForbiddenException(
        'Solo el docente responsable puede calificar esta entrega.',
      );
    }

    if (submission.grade !== null) {
      throw new ConflictException(
        'Esta entrega ya fue calificada.',
      );
    }

    const updated = await this.prisma.submission.updateMany({
      where: {
        id: submissionId,
        grade: null,
      },
      data: {
        grade: dto.grade,
      },
    });

    if (updated.count !== 1) {
      throw new ConflictException(
        'La entrega ya fue calificada por otro proceso.',
      );
    }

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
        student: {
          select: {
            enrollmentCode: true,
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

    if (!result) {
      throw new NotFoundException(
        'No se encontró la entrega después de calificarla.',
      );
    }

    return {
      message: 'Entrega calificada correctamente.',
      submission: {
        ...result,
        grade:
          result.grade === null
            ? null
            : Number(result.grade),
      },
    };
  }
}

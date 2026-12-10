
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateGroupDto } from './dto/create-group.dto';

@Injectable()
export class GroupsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Bloqueo compartido con SchedulesService.
   * Protege los cambios de docente y la creación de horarios.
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
  }

  async create(dto: CreateGroupDto) {
    const [subject, teacher, period] = await Promise.all([
      this.prisma.subject.findUnique({
        where: { id: dto.subjectId },
      }),
      this.prisma.teacher.findUnique({
        where: { id: dto.teacherId },
        include: { user: true },
      }),
      this.prisma.academicPeriod.findUnique({
        where: { id: dto.academicPeriodId },
      }),
    ]);

    if (!subject) {
      throw new NotFoundException(
        'La materia indicada no existe.',
      );
    }

    if (!teacher || teacher.user.status !== 'ACTIVE') {
      throw new NotFoundException(
        'El docente no existe o su cuenta no está activa.',
      );
    }

    if (!period) {
      throw new NotFoundException(
        'El período académico no existe.',
      );
    }

    const existingGroup = await this.prisma.group.findFirst({
      where: {
        name: {
          equals: dto.name.trim(),
          mode: 'insensitive',
        },
        academicPeriodId: dto.academicPeriodId,
      },
    });

    if (existingGroup) {
      throw new ConflictException(
        'Ya existe un grupo con ese nombre en el período.',
      );
    }

    const group = await this.prisma.group.create({
      data: {
        name: dto.name.trim(),
        capacity: dto.capacity,
        subjectId: dto.subjectId,
        teacherId: dto.teacherId,
        academicPeriodId: dto.academicPeriodId,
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

    return this.formatGroup(group);
  }

  async findAll(role: string, userId: string) {
    const where =
      role === 'TEACHER'
        ? {
            teacher: {
              userId,
            },
          }
        : {};

    const groups = await this.prisma.group.findMany({
      where,
      orderBy: {
        createdAt: 'desc',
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
          select: { enrollments: true },
        },
      },
    });

    return groups.map((group) => this.formatGroup(group));
  }

  async findOne(id: string, role: string, userId: string) {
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

    if (!group) {
      throw new NotFoundException(
        'No se encontró el grupo.',
      );
    }

    if (role === 'TEACHER' && group.teacher.userId !== userId) {
      throw new ForbiddenException(
        'No tienes permiso para consultar este grupo.',
      );
    }

    return this.formatGroup(group);
  }

  async reassignTeacher(groupId: string, teacherId: string) {
    const maxRetries = 3;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            // 1. Bloquear el grupo.
            await this.lockResource(
              tx,
              `group:${groupId}`,
            );

            const group = await tx.group.findUnique({
              where: { id: groupId },
              include: {
                schedules: true,
              },
            });

            if (!group) {
              throw new NotFoundException(
                'No se encontró el grupo.',
              );
            }

            // 2. Bloquear al nuevo docente.
            await this.lockResource(
              tx,
              `teacher:${teacherId}`,
            );

            // 3. Consultar al docente.
            const teacher = await tx.teacher.findUnique({
              where: { id: teacherId },
              include: {
                user: true,
              },
            });

            if (!teacher || teacher.user.status !== 'ACTIVE') {
              throw new NotFoundException(
                'El docente no existe o su cuenta no está activa.',
              );
            }

            if (group.teacherId === teacherId) {
              throw new ConflictException(
                'El grupo ya está asignado a este docente.',
              );
            }

            // 4. Consultar los horarios del nuevo docente.
            const teacherSchedules = await tx.schedule.findMany({
              where: {
                group: {
                  teacherId,
                  id: { not: groupId },
                },
              },
              include: {
                group: {
                  select: {
                    id: true,
                    name: true,
                  },
                },
              },
            });

            // 5. Validar cruces.
            for (const currentSchedule of group.schedules) {
              for (const teacherSchedule of teacherSchedules) {
                if (
                  currentSchedule.day !== teacherSchedule.day
                ) {
                  continue;
                }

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

                const overlaps =
                  currentStart < otherEnd &&
                  otherStart < currentEnd;

                if (overlaps) {
                  throw new ConflictException(
                    `No se puede reasignar el grupo: el docente ya tiene el grupo ${teacherSchedule.group.name} en ese horario.`,
                  );
                }
              }
            }

            // 6. Actualizar la asignación.
            const updatedGroup = await tx.group.update({
              where: { id: groupId },
              data: {
                teacherId,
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
          {
            isolationLevel:
              Prisma.TransactionIsolationLevel.Serializable,
          },
        );
      } catch (error) {
        const serializationConflict =
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2034';

        if (serializationConflict && attempt < maxRetries) {
          continue;
        }

        if (serializationConflict) {
          throw new ConflictException(
            'No fue posible reasignar el docente debido a operaciones simultáneas. Intenta nuevamente.',
          );
        }

        throw error;
      }
    }

    throw new ConflictException(
      'No fue posible reasignar el docente.',
    );
  }

  private toMinutes(time: string): number {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      throw new ConflictException(
        `El horario ${time} tiene un formato inválido.`,
      );
    }

    const [hours, minutes] = time.split(':').map(Number);

    return hours * 60 + minutes;
  }

  private formatGroup(group: any) {
    return {
      ...group,
      subject: {
        ...group.subject,
        enrollmentCost: Number(
          group.subject.enrollmentCost,
        ),
        monthlyCost: Number(
          group.subject.monthlyCost,
        ),
      },
      enrolledStudents: group._count.enrollments,
      availableSeats: Math.max(
        0,
        group.capacity - group._count.enrollments,
      ),
    };
  }
}


import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateScheduleDto } from './dto/create-schedule.dto';

@Injectable()
export class SchedulesService {
  constructor(private readonly prisma: PrismaService) {}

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

  async create(dto: CreateScheduleDto) {
    const start = this.toMinutes(dto.startTime);
    const end = this.toMinutes(dto.endTime);

    if (end <= start) {
      throw new BadRequestException(
        'La hora de finalización debe ser posterior a la hora de inicio.',
      );
    }

    const maxRetries = 3;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            // Primero bloqueamos el grupo.
            await this.lockResource(tx, `group:${dto.groupId}`);

            const group = await tx.group.findUnique({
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

            if (!group) {
              throw new NotFoundException(
                'No se encontró el grupo.',
              );
            }

            // Después bloqueamos al docente.
            await this.lockResource(
              tx,
              `teacher:${group.teacherId}`,
            );

            // Consultamos nuevamente el grupo después de obtener
            // los bloqueos para trabajar con datos actualizados.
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

            if (currentGroup.teacher.user.status !== 'ACTIVE') {
              throw new BadRequestException(
                'No se puede asignar un horario a un grupo cuyo docente no está activo.',
              );
            }

            // Revisar los horarios existentes del grupo.
            const groupSchedules = await tx.schedule.findMany({
              where: {
                groupId: dto.groupId,
                day: dto.day as any,
              },
            });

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

            // Revisar todos los grupos del docente.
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
                    name: true,
                  },
                },
              },
            });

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
              throw new ConflictException(
                `El docente ya tiene otro grupo (${teacherConflict.group.name}) en ese horario.`,
              );
            }

            return tx.schedule.create({
              data: {
                groupId: dto.groupId,
                day: dto.day as any,
                startTime: dto.startTime,
                endTime: dto.endTime,
              },
              include: {
                group: {
                  select: {
                    id: true,
                    name: true,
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
            'No fue posible asignar el horario debido a operaciones simultáneas. Intenta nuevamente.',
          );
        }

        throw error;
      }
    }

    throw new ConflictException(
      'No fue posible asignar el horario.',
    );
  }

  async findAll(role: string, userId: string) {
    const where =
      role === 'TEACHER'
        ? {
            group: {
              teacher: {
                userId,
              },
            },
          }
        : {};

    return this.prisma.schedule.findMany({
      where,
      orderBy: [
        { day: 'asc' },
        { startTime: 'asc' },
      ],
      include: {
        group: {
          include: {
            subject: true,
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
            academicPeriod: true,
          },
        },
      },
    });
  }

  async findByGroup(
    groupId: string,
    role: string,
    userId: string,
  ) {
    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
      select: {
        id: true,
        teacher: {
          select: {
            userId: true,
          },
        },
      },
    });

    if (!group) {
      throw new NotFoundException(
        'No se encontró el grupo.',
      );
    }

    if (
      role === 'TEACHER' &&
      group.teacher.userId !== userId
    ) {
      throw new ForbiddenException(
        'No tienes permiso para consultar los horarios de este grupo.',
      );
    }

    return this.prisma.schedule.findMany({
      where: { groupId },
      orderBy: [
        { day: 'asc' },
        { startTime: 'asc' },
      ],
    });
  }

  private toMinutes(time: string): number {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      throw new BadRequestException(
        `La hora "${time}" no tiene un formato válido. Utiliza HH:mm.`,
      );
    }

    const [hours, minutes] = time.split(':').map(Number);

    return hours * 60 + minutes;
  }

  private overlaps(
    startA: number,
    endA: number,
    startB: number,
    endB: number,
  ): boolean {
    return startA < endB && startB < endA;
  }
}


import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class EnrollmentsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Obtiene la fecha actual de Sonora y la normaliza
   * a medianoche UTC para comparar campos DATE.
   */
  private getSonoraDate(): Date {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Hermosillo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());

    const year = Number(
      parts.find((part) => part.type === 'year')?.value,
    );

    const month = Number(
      parts.find((part) => part.type === 'month')?.value,
    );

    const day = Number(
      parts.find((part) => part.type === 'day')?.value,
    );

    return new Date(Date.UTC(year, month - 1, day));
  }

  /**
   * Convierte HH:mm a minutos para comparar horarios.
   */
  private toMinutes(time: string): number {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      throw new BadRequestException(
        `El formato de hora ${time} no es válido. Utiliza HH:mm.`,
      );
    }

    const [hours, minutes] = time.split(':').map(Number);

    return hours * 60 + minutes;
  }

  /**
   * Bloquea un recurso durante la transacción actual.
   * Se utiliza una clave independiente de la utilizada
   * por el módulo de pagos.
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
}

  /**
   * Inscribe al estudiante autenticado en un grupo.
   *
   * Protecciones:
   * - Cuenta activa.
   * - Sin obligaciones vencidas.
   * - Periodo académico vigente.
   * - Docente activo.
   * - Grupo con horarios.
   * - Sin materias duplicadas.
   * - Límite de créditos.
   * - Sin cruces de horarios.
   * - Capacidad disponible.
   * - Obligaciones de inscripción sin duplicados.
   * - Bloqueos ante operaciones simultáneas.
   */
  async create(userId: string, groupId: string) {
    const maxRetries = 3;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            // 1. Identificar al estudiante.
            const studentIdentity = await tx.student.findUnique({
              where: {
                userId,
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

            // 2. Bloquear al estudiante para evitar
            // inscripciones simultáneas que excedan sus créditos.
            await this.lockEnrollmentResource(
              tx,
              `student:${studentIdentity.id}`,
            );

            // 3. Bloquear el grupo para proteger su capacidad.
            await this.lockEnrollmentResource(
              tx,
              `group:${groupId}`,
            );

            // 4. Consultar nuevamente el expediente.
            const student = await tx.student.findUnique({
              where: {
                id: studentIdentity.id,
              },
              include: {
                user: {
                  select: {
                    id: true,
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

            if (!student) {
              throw new ForbiddenException(
                'No se encontró el expediente del estudiante.',
              );
            }

            const today = this.getSonoraDate();

            // 5. Verificar que la cuenta esté activa.
            if (student.user.status !== 'ACTIVE') {
              throw new ForbiddenException(
                'Tu cuenta no está activa y no puedes realizar inscripciones.',
              );
            }

            // 6. Bloquear inscripciones con adeudos vencidos.
            if (student.obligations.length > 0) {
              throw new ForbiddenException(
                'Tienes obligaciones financieras vencidas. Regulariza tus pagos antes de inscribirte.',
              );
            }

            // 7. Buscar el grupo y sus relaciones.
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

            // 8. Verificar que el docente esté activo.
            if (group.teacher.user.status !== 'ACTIVE') {
              throw new BadRequestException(
                'El docente asignado al grupo no está activo.',
              );
            }

            // 9. Verificar que existan horarios.
            if (group.schedules.length === 0) {
              throw new BadRequestException(
                'El grupo todavía no tiene horarios configurados.',
              );
            }

            // 10. Validar fechas del periodo académico.
            const periodStart = new Date(
              group.academicPeriod.startDate,
            );

            const periodEnd = new Date(
              group.academicPeriod.endDate,
            );

            if (today < periodStart) {
              throw new BadRequestException(
                'El periodo académico todavía no ha iniciado.',
              );
            }

            if (today > periodEnd) {
              throw new BadRequestException(
                'El periodo académico ya finalizó.',
              );
            }

            // 11. Buscar una inscripción anterior.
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

            // 12. Obtener inscripciones activas del periodo.
            const activeEnrollments =
              await tx.enrollment.findMany({
                where: {
                  studentId: student.id,
                  status: 'ACTIVE',
                  group: {
                    academicPeriodId: group.academicPeriodId,
                  },
                },
                include: {
                  group: {
                    include: {
                      subject: true,
                      schedules: true,
                    },
                  },
                },
              });

            // 13. Evitar materias duplicadas.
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

            // 14. Calcular los créditos actuales.
            const currentCredits = activeEnrollments.reduce(
              (total, enrollment) =>
                total + enrollment.group.subject.credits,
              0,
            );

            const newTotalCredits =
              currentCredits + group.subject.credits;

            if (
              newTotalCredits >
              group.academicPeriod.maxCredits
            ) {
              throw new BadRequestException(
                `La inscripción excede el límite de créditos. Créditos actuales: ${currentCredits}. Créditos de la materia: ${group.subject.credits}. Máximo permitido: ${group.academicPeriod.maxCredits}.`,
              );
            }

            // 15. Validar cruces de horarios.
            for (const newSchedule of group.schedules) {
              const newStart = this.toMinutes(
                newSchedule.startTime,
              );

              const newEnd = this.toMinutes(
                newSchedule.endTime,
              );

              if (newEnd <= newStart) {
                throw new BadRequestException(
                  'Un horario del grupo tiene una hora final inválida.',
                );
              }

              for (const enrollment of activeEnrollments) {
                for (const existingSchedule of enrollment.group
                  .schedules) {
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

                  if (existingEnd <= existingStart) {
                    throw new BadRequestException(
                      `El grupo ${enrollment.group.name} tiene un horario inválido.`,
                    );
                  }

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

            // 16. Validar capacidad del grupo.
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

            // 17. Consultar el cargo de inscripción anterior.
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

            // No reactivar si existe un cargo sin liquidar.
            if (
              previousEnrollmentFee &&
              previousEnrollmentFee.status !== 'PAID'
            ) {
              throw new ConflictException(
                'No puedes reactivar esta inscripción porque tiene un cargo de inscripción pendiente o vencido. Regulariza el pago primero.',
              );
            }

            // 18. Crear o reactivar la inscripción.
            const enrollment = duplicateEnrollment
              ? await tx.enrollment.update({
                  where: {
                    id: duplicateEnrollment.id,
                  },
                  data: {
                    status: 'ACTIVE',
                  },
                })
              : await tx.enrollment.create({
                  data: {
                    studentId: student.id,
                    groupId,
                    status: 'ACTIVE',
                  },
                });

            // 19. Calcular la fecha límite del cargo.
            const enrollmentDueDate = new Date(today);

            enrollmentDueDate.setUTCDate(
              enrollmentDueDate.getUTCDate() + 10,
            );

            // 20. Crear el cargo de inscripción cuando corresponda.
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
                    billingPeriod: 'INSCRIP',
                  },
                ],
                skipDuplicates: true,
              });

              enrollmentFeeGenerated = result.count > 0;
            }

            // 21. Calcular lugares disponibles.
            const availableSeats = Math.max(
              0,
              group.capacity - enrolledCount - 1,
            );

            return {
              message: duplicateEnrollment
                ? 'Tu inscripción fue reactivada correctamente.'
                : 'Inscripción realizada correctamente.',
              enrollment,
              academicSummary: {
                currentCredits,
                addedCredits: group.subject.credits,
                totalCredits: newTotalCredits,
                maxCredits: group.academicPeriod.maxCredits,
              },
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
                enrolledCount: enrolledCount + 1,
                availableSeats,
              },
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
          {
            isolationLevel:
              Prisma.TransactionIsolationLevel.Serializable,
          },
        );
      } catch (error) {
        const isSerializationConflict =
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2034';

        if (isSerializationConflict && attempt < maxRetries) {
          continue;
        }

        if (isSerializationConflict) {
          throw new ConflictException(
            'No fue posible completar la inscripción debido a operaciones simultáneas. Intenta nuevamente.',
          );
        }

        throw error;
      }
    }

    throw new ConflictException(
      'No fue posible completar la inscripción.',
    );
  }

  /**
   * Consulta las inscripciones del estudiante autenticado.
   */
  async findMyEnrollments(userId: string) {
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

    const enrollments = await this.prisma.enrollment.findMany({
      where: {
        studentId: student.id,
      },
      orderBy: {
        createdAt: 'desc',
      },
      include: {
        group: {
          include: {
            subject: true,
            academicPeriod: true,
            schedules: {
              orderBy: {
                day: 'asc',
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

    return enrollments.map((enrollment) => ({
      id: enrollment.id,
      status: enrollment.status,
      createdAt: enrollment.createdAt,
      group: {
        id: enrollment.group.id,
        name: enrollment.group.name,
        capacity: enrollment.group.capacity,
        subject: {
          id: enrollment.group.subject.id,
          code: enrollment.group.subject.code,
          name: enrollment.group.subject.name,
          credits: enrollment.group.subject.credits,
          enrollmentCost: Number(
            enrollment.group.subject.enrollmentCost,
          ),
          monthlyCost: Number(
            enrollment.group.subject.monthlyCost,
          ),
        },
        academicPeriod: {
          id: enrollment.group.academicPeriod.id,
          name: enrollment.group.academicPeriod.name,
          startDate: enrollment.group.academicPeriod.startDate,
          endDate: enrollment.group.academicPeriod.endDate,
          maxCredits: enrollment.group.academicPeriod.maxCredits,
        },
        schedules: enrollment.group.schedules.map((schedule) => ({
          id: schedule.id,
          day: schedule.day,
          startTime: schedule.startTime,
          endTime: schedule.endTime,
        })),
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

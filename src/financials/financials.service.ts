
import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { CreateObligationDto } from './dto/create-obligation.dto';

const TIME_ZONE = 'America/Hermosillo';

@Injectable()
export class FinancialsService {
  private readonly logger = new Logger(FinancialsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Obtiene la fecha actual de Sonora sin depender
   * de la zona horaria configurada en el servidor.
   */
  private getSonoraDate() {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: TIME_ZONE,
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

    return {
      year,
      month,
      day,
      date: new Date(Date.UTC(year, month - 1, day)),
    };
  }

  /**
   * Genera las mensualidades diariamente a las 00:20,
   * utilizando la zona horaria de Sonora.
   */
  @Cron('20 0 * * *', {
    timeZone: TIME_ZONE,
  })
  async generateMonthlyObligations() {
    const { year, month, day } = this.getSonoraDate();

    if (day < 10) {
      return {
        executed: false,
        message: 'Todavía no corresponde generar mensualidades.',
      };
    }

    const billingDate = new Date(
      Date.UTC(year, month - 1, 10),
    );

    const billingPeriod = [
      year,
      String(month).padStart(2, '0'),
    ].join('-');

    return this.prisma.$transaction(async (tx) => {
      const lock = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(824731906) AS locked
      `;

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

      const enrollments = await tx.enrollment.findMany({
        where: {
          status: 'ACTIVE',
          group: {
            academicPeriod: {
              is: {
                startDate: { lte: billingDate },
                endDate: { gte: billingDate },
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
                  name: true,
                  monthlyCost: true,
                },
              },
            },
          },
        },
      });

      const monthlyObligations = enrollments
        .filter(
          (enrollment) =>
            Number(enrollment.group.subject.monthlyCost) > 0,
        )
        .map((enrollment) => ({
          studentId: enrollment.studentId,
          enrollmentId: enrollment.id,
          category: 'MONTHLY' as const,
          description:
            `Mensualidad ${enrollment.group.subject.name} - ${billingPeriod}`,
          amount: enrollment.group.subject.monthlyCost,
          dueDate: billingDate,
          billingPeriod,
        }));

      if (monthlyObligations.length === 0) {
        return {
          executed: true,
          billingPeriod,
          candidates: 0,
          generated: 0,
          message: 'No hay mensualidades que generar.',
        };
      }

      const result = await tx.obligation.createMany({
        data: monthlyObligations,
        skipDuplicates: true,
      });

      const summary = {
        executed: true,
        billingPeriod,
        candidates: monthlyObligations.length,
        generated: result.count,
        duplicatesSkipped:
          monthlyObligations.length - result.count,
        processedAt: new Date().toISOString(),
      };

      this.logger.log(
        `Generación mensual completada: ${JSON.stringify(summary)}`,
      );

      return summary;
    });
  }

  /**
   * Detecta obligaciones vencidas y actualiza las cuentas.
   * Se ejecuta diariamente a las 00:10, hora de Sonora.
   */
  @Cron('10 0 * * *', {
    timeZone: TIME_ZONE,
  })
  async processOverdueObligations() {
    const { date: today } = this.getSonoraDate();

    return this.prisma.$transaction(async (tx) => {
      const lock = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(824731905) AS locked
      `;

      if (!lock[0]?.locked) {
        this.logger.warn(
          'El proceso financiero ya está siendo ejecutado por otra instancia.',
        );

        return { executed: false };
      }

      const overdueResult = await tx.obligation.updateMany({
        where: {
          status: 'PENDING',
          dueDate: {
            lt: today,
          },
        },
        data: {
          status: 'OVERDUE',
        },
      });

      const studentsWithDebt = await tx.student.findMany({
        where: {
          obligations: {
            some: {
              status: 'OVERDUE',
            },
          },
        },
        select: {
          userId: true,
        },
      });

      const userIdsWithDebt = studentsWithDebt.map(
        (student) => student.userId,
      );

      const suspendedResult =
        userIdsWithDebt.length > 0
          ? await tx.user.updateMany({
              where: {
                id: { in: userIdsWithDebt },
                status: 'ACTIVE',
              },
              data: {
                status: 'SUSPENDED_FOR_DEBT',
              },
            })
          : { count: 0 };

      const usersToReactivate = await tx.user.findMany({
        where: {
          status: 'SUSPENDED_FOR_DEBT',
          student: {
            is: {
              obligations: {
                none: {
                  status: 'OVERDUE',
                },
              },
            },
          },
        },
        select: {
          id: true,
        },
      });

      const reactivatedResult =
        usersToReactivate.length > 0
          ? await tx.user.updateMany({
              where: {
                id: {
                  in: usersToReactivate.map((user) => user.id),
                },
                status: 'SUSPENDED_FOR_DEBT',
              },
              data: {
                status: 'ACTIVE',
              },
            })
          : { count: 0 };

      const result = {
        executed: true,
        overdueObligations: overdueResult.count,
        suspendedAccounts: suspendedResult.count,
        reactivatedAccounts: reactivatedResult.count,
        processedAt: new Date().toISOString(),
      };

      this.logger.log(
        `Proceso financiero completado: ${JSON.stringify(result)}`,
      );

      return result;
    });
  }

  /**
   * Registra una obligación financiera adicional.
   * Permite vencimiento el mismo día o en una fecha futura.
   */
  async createManualObligation(dto: CreateObligationDto) {
    const student = await this.prisma.student.findUnique({
      where: {
        id: dto.studentId,
      },
      select: {
        id: true,
        enrollmentCode: true,
        user: {
          select: {
            firstName: true,
            lastName: true,
            status: true,
          },
        },
      },
    });

    if (!student) {
      throw new NotFoundException(
        'No se encontró el estudiante indicado.',
      );
    }

    if (
      student.user.status === 'INACTIVE' ||
      student.user.status === 'PENDING_APPROVAL'
    ) {
      throw new BadRequestException(
        'El estudiante no está habilitado para recibir obligaciones.',
      );
    }

    const datePattern = /^\d{4}-\d{2}-\d{2}$/;

    if (!datePattern.test(dto.dueDate)) {
      throw new BadRequestException(
        'La fecha debe tener el formato YYYY-MM-DD.',
      );
    }

    const dueDate = new Date(`${dto.dueDate}T00:00:00.000Z`);

    if (
      Number.isNaN(dueDate.getTime()) ||
      dueDate.toISOString().slice(0, 10) !== dto.dueDate
    ) {
      throw new BadRequestException(
        'La fecha límite de pago no es válida.',
      );
    }

    const { date: today } = this.getSonoraDate();

    if (dueDate < today) {
      throw new BadRequestException(
        'La fecha límite no puede ser anterior al día actual de Sonora.',
      );
    }

    const obligation = await this.prisma.obligation.create({
      data: {
        studentId: student.id,
        category: 'OTHER',
        description: dto.description,
        amount: dto.amount,
        dueDate,
        status: 'PENDING',
      },
    });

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
        amount: Number(obligation.amount),
        dueDate: obligation.dueDate,
        status: obligation.status,
      },
      currency: 'MXN',
    };
  }

  /**
   * Consulta el estado de cuenta del estudiante autenticado.
   */
  async getMyStatement(userId: string) {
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
        obligations: {
          orderBy: {
            dueDate: 'desc',
          },
          include: {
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

    const obligations = student.obligations.map((obligation) => {
      const paidInCents = obligation.payments
        .filter((payment) => payment.status === 'APPROVED')
        .reduce(
          (total, payment) =>
            total + Math.round(Number(payment.amount) * 100),
          0,
        );

      const amountInCents = Math.round(
        Number(obligation.amount) * 100,
      );

      return {
        id: obligation.id,
        category: obligation.category,
        description: obligation.description,
        billingPeriod: obligation.billingPeriod,
        amount: amountInCents / 100,
        paidAmount: paidInCents / 100,
        remainingAmount:
          Math.max(0, amountInCents - paidInCents) / 100,
        dueDate: obligation.dueDate,
        status: obligation.status,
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

    const totalInCents = obligations.reduce(
      (sum, obligation) =>
        sum + Math.round(obligation.amount * 100),
      0,
    );

    const paidInCents = obligations.reduce(
      (sum, obligation) =>
        sum + Math.round(obligation.paidAmount * 100),
      0,
    );

    const overdueInCents = obligations
      .filter((obligation) => obligation.status === 'OVERDUE')
      .reduce(
        (sum, obligation) =>
          sum + Math.round(obligation.remainingAmount * 100),
        0,
      );

    return {
      student: {
        id: student.id,
        enrollmentCode: student.enrollmentCode,
        ...student.user,
      },
      currency: 'MXN',
      summary: {
        totalObligations: totalInCents / 100,
        totalPaid: paidInCents / 100,
        totalRemaining:
          Math.max(0, totalInCents - paidInCents) / 100,
        totalOverdue: overdueInCents / 100,
        overdueObligations: obligations.filter(
          (obligation) => obligation.status === 'OVERDUE',
        ).length,
      },
      obligations,
    };
  }
}

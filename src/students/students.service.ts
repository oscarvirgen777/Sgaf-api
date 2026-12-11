
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { Prisma } from '../generated/prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { RegisterStudentDto } from './dto/register-student.dto';
import { QueryStudentsDto } from './dto/query-students.dto';

@Injectable()
export class StudentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
  ) {}

  // Obtiene la fecha actual usando la zona horaria de Sonora.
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

  // Registro público de estudiantes.
  async register(dto: RegisterStudentDto) {
    const normalizedEmail = dto.email.trim().toLowerCase();

    const passwordHash = await bcrypt.hash(
      dto.password,
      12,
    );

    const enrollmentCode = `SGAF-${randomBytes(4)
      .toString('hex')
      .toUpperCase()}`;

    try {
      const result = await this.prisma.$transaction(
        async (tx) => {
          const user = await tx.user.create({
            data: {
              email: normalizedEmail,
              passwordHash,
              firstName: dto.firstName.trim(),
              lastName: dto.lastName.trim(),
              phone: dto.phone?.trim() || null,
              role: 'STUDENT',
              status: 'PENDING_APPROVAL',
            },
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
              role: true,
              status: true,
            },
          });

          const tutor = await tx.tutor.create({
            data: {
              firstName: dto.tutorFirstName.trim(),
              lastName: dto.tutorLastName.trim(),
              email: dto.tutorEmail?.trim().toLowerCase() || null,
              phone: dto.tutorPhone.trim(),
            },
          });

          const student = await tx.student.create({
            data: {
              userId: user.id,
              tutorId: tutor.id,
              enrollmentCode,
            },
          });

          const obligation = await tx.obligation.create({
            data: {
              studentId: student.id,
              category: 'ENROLLMENT',
              description: 'Pago de inscripción inicial',
              amount: 2000,
              dueDate: this.getSonoraDate(),
              status: 'PENDING',
            },
          });

          return {
            user,
            student,
            tutor,
            obligation,
          };
        },
      );

      // Genera el token temporal después de crear el registro.
      const paymentAccess =
        await this.authService.createRegistrationPaymentToken(
          result.user.id,
        );

      return {
        message:
          'Registro realizado correctamente. Tu cuenta está pendiente de aprobación.',
        registration: {
          user: result.user,
          enrollmentCode: result.student.enrollmentCode,
          tutor: {
            firstName: result.tutor.firstName,
            lastName: result.tutor.lastName,
          },
          enrollmentPayment: {
            amount: Number(result.obligation.amount),
            currency: 'MXN',
            status: result.obligation.status,
            description: result.obligation.description,
          },
          paymentAccess,
        },
      };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'Ya existe una cuenta con ese correo electrónico.',
        );
      }

      throw error;
    }
  }

  // Aprobación de estudiantes por administración o recepción.
  async approveStudent(studentId: string) {
    return this.prisma.$transaction(async (tx) => {
      const student = await tx.student.findUnique({
        where: {
          id: studentId,
        },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
              status: true,
            },
          },
          obligations: {
            where: {
              category: 'ENROLLMENT',
              status: 'PAID',
            },
            include: {
              payments: {
                where: {
                  status: 'APPROVED',
                },
                select: {
                  id: true,
                  amount: true,
                },
              },
            },
          },
        },
      });

      if (!student) {
        throw new NotFoundException(
          'Estudiante no encontrado.',
        );
      }

      if (student.user.status !== 'PENDING_APPROVAL') {
        throw new ConflictException(
          'La cuenta no está pendiente de aprobación.',
        );
      }

      const hasApprovedPayment = student.obligations.some(
        (obligation) => {
          const approvedAmount = obligation.payments.reduce(
            (total, payment) =>
              total + Number(payment.amount),
            0,
          );

          return (
            approvedAmount >= Number(obligation.amount)
          );
        },
      );

      if (!hasApprovedPayment) {
        throw new ConflictException(
          'No se puede aprobar al estudiante: la inscripción no tiene un pago aprobado por el importe completo.',
        );
      }

      const updated = await tx.user.updateMany({
        where: {
          id: student.userId,
          status: 'PENDING_APPROVAL',
        },
        data: {
          status: 'ACTIVE',
        },
      });

      if (updated.count !== 1) {
        throw new ConflictException(
          'La cuenta ya fue procesada por otro usuario.',
        );
      }

      return {
        message: 'Estudiante aprobado correctamente.',
        student: {
          id: student.id,
          enrollmentCode: student.enrollmentCode,
          firstName: student.user.firstName,
          lastName: student.user.lastName,
          email: student.user.email,
          status: 'ACTIVE',
        },
      };
    });
  }

  // Consulta de estudiantes con filtros y paginación.
  async findAll(query: QueryStudentsDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const search = query.search?.trim();

    const conditions: Prisma.StudentWhereInput[] = [];

    if (query.status) {
      conditions.push({
        user: {
          is: {
            status: query.status as Prisma.UserWhereInput['status'],
          },
        },
      });
    }

    if (search) {
      conditions.push({
        OR: [
          {
            enrollmentCode: {
              contains: search,
              mode: 'insensitive',
            },
          },
          {
            user: {
              is: {
                firstName: {
                  contains: search,
                  mode: 'insensitive',
                },
              },
            },
          },
          {
            user: {
              is: {
                lastName: {
                  contains: search,
                  mode: 'insensitive',
                },
              },
            },
          },
          {
            user: {
              is: {
                email: {
                  contains: search,
                  mode: 'insensitive',
                },
              },
            },
          },
        ],
      });
    }

    const where: Prisma.StudentWhereInput = {
      AND: conditions,
    };

    const [students, total] = await this.prisma.$transaction([
      this.prisma.student.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: {
          createdAt: 'desc',
        },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
              phone: true,
              status: true,
              role: true,
              createdAt: true,
            },
          },
          tutor: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              phone: true,
            },
          },
          obligations: {
            select: {
              id: true,
              category: true,
              description: true,
              amount: true,
              status: true,
              dueDate: true,
            },
          },
        },
      }),

      this.prisma.student.count({
        where,
      }),
    ]);

    return {
      data: students.map((student) => ({
        id: student.id,
        enrollmentCode: student.enrollmentCode,
        createdAt: student.createdAt,
        user: student.user,
        tutor: student.tutor,
        obligations: student.obligations.map((obligation) => ({
          ...obligation,
          amount: Number(obligation.amount),
          currency: 'MXN',
        })),
      })),
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }
}

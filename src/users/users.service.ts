
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto } from './dto/create-user.dto';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
  ) {}

  async create(dto: CreateUserDto) {
    const normalizedEmail = dto.email.trim().toLowerCase();

    if (
      dto.role === 'TEACHER' &&
      (!dto.specialty || !dto.hireDate)
    ) {
      throw new ConflictException(
        'Los docentes necesitan especialidad y fecha de contratación.',
      );
    }

    const passwordHash = await bcrypt.hash(dto.password, 12);

    if (dto.role === 'TEACHER') {
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;

  if (!datePattern.test(dto.hireDate!)) {
    throw new BadRequestException(
      'La fecha de contratación debe tener formato YYYY-MM-DD.',
    );
  }

  const hireDate = new Date(`${dto.hireDate}T00:00:00.000Z`);

  if (
    Number.isNaN(hireDate.getTime()) ||
    hireDate.toISOString().slice(0, 10) !== dto.hireDate
  ) {
    throw new BadRequestException(
      'La fecha de contratación no es válida.',
    );
  }

  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Hermosillo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  if (dto.hireDate > today) {
    throw new BadRequestException(
      'La fecha de contratación no puede ser futura.',
    );
  }
}

    try {
      const user = await this.prisma.user.create({
        data: {
          email: normalizedEmail,
          passwordHash,
          firstName: dto.firstName.trim(),
          lastName: dto.lastName.trim(),
          phone: dto.phone?.trim(),
          role: dto.role,
          status: 'ACTIVE',

          ...(dto.role === 'TEACHER'
            ? {
                teacher: {
                  create: {
                    specialty: dto.specialty!.trim(),
                    hireDate: new Date(dto.hireDate!),
                  },
                },
              }
            : {}),
        },

        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          phone: true,
          role: true,
          status: true,
          teacher: {
            select: {
              specialty: true,
              hireDate: true,
            },
          },
        },
      });

      return {
        message: 'Usuario creado correctamente.',
        user,
      };
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'Ya existe un usuario con ese correo electrónico.',
        );
      }

      throw error;
    }
  }

  async suspendStudent(userId: string, reason: string) {
    const normalizedReason = reason?.trim();

    if (!normalizedReason || normalizedReason.length < 5) {
      throw new BadRequestException(
        'El motivo debe tener al menos 5 caracteres.',
      );
    }

    if (normalizedReason.length > 500) {
      throw new BadRequestException(
        'El motivo no puede superar los 500 caracteres.',
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        status: true,
      },
    });

    if (!user) {
      throw new NotFoundException(
        'No se encontró el usuario.',
      );
    }

    if (user.role !== 'STUDENT') {
      throw new BadRequestException(
        'La suspensión administrativa de este módulo solo aplica a alumnos.',
      );
    }

    if (
      user.status !== 'ACTIVE' &&
      user.status !== 'SUSPENDED_FOR_DEBT'
    ) {
      throw new ConflictException(
        'El alumno no tiene un estado que permita esta suspensión.',
      );
    }

    const updatedUser = await this.prisma.user.update({
      where: { id: userId },
      data: {
        status: 'SUSPENDED_ADMINISTRATIVE',
        administrativeSuspensionReason: normalizedReason,
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        status: true,
        administrativeSuspensionReason: true,
      },
    });

    return {
      message: 'Alumno suspendido administrativamente.',
      user: updatedUser,
    };
  }

  async reactivateStudent(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        status: true,
        student: {
          select: {
            obligations: {
              where: { status: 'OVERDUE' },
              select: { id: true },
              take: 1,
            },
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException(
        'No se encontró el usuario.',
      );
    }

    if (user.role !== 'STUDENT') {
      throw new BadRequestException(
        'La reactivación de este módulo solo aplica a alumnos.',
      );
    }

    if (user.status !== 'SUSPENDED_ADMINISTRATIVE') {
      throw new ConflictException(
        'El alumno no tiene una suspensión administrativa activa.',
      );
    }

    const hasOverdueDebt =
      (user.student?.obligations.length ?? 0) > 0;

    const updatedUser = await this.prisma.user.update({
      where: { id: userId },
      data: {
        status: hasOverdueDebt
          ? 'SUSPENDED_FOR_DEBT'
          : 'ACTIVE',
        administrativeSuspensionReason: null,
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        status: true,
        administrativeSuspensionReason: true,
      },
    });

    return {
      message: hasOverdueDebt
        ? 'Se retiró la suspensión administrativa, pero el alumno continúa suspendido por adeudos vencidos.'
        : 'La cuenta del alumno fue reactivada correctamente.',
      user: updatedUser,
    };
  }
}

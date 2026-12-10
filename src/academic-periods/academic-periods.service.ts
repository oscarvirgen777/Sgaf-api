
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateAcademicPeriodDto } from './dto/create-academic-period.dto';

@Injectable()
export class AcademicPeriodsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateAcademicPeriodDto) {
    const startDate = new Date(`${dto.startDate}T00:00:00.000Z`);
    const endDate = new Date(`${dto.endDate}T00:00:00.000Z`);

    if (endDate <= startDate) {
      throw new BadRequestException(
        'La fecha de finalización debe ser posterior a la fecha de inicio.',
      );
    }

    const existingPeriod = await this.prisma.academicPeriod.findFirst({
      where: {
        name: {
          equals: dto.name.trim(),
          mode: 'insensitive',
        },
      },
    });

    if (existingPeriod) {
      throw new ConflictException(
        'Ya existe un período académico con ese nombre.',
      );
    }

    return this.prisma.academicPeriod.create({
      data: {
        name: dto.name.trim(),
        startDate,
        endDate,
        maxCredits: dto.maxCredits,
      },
    });
  }

  async findAll() {
    return this.prisma.academicPeriod.findMany({
      orderBy: {
        startDate: 'desc',
      },
      include: {
        _count: {
          select: {
            groups: true,
          },
        },
      },
    });
  }

  async findOne(id: string) {
    const period = await this.prisma.academicPeriod.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            groups: true,
          },
        },
      },
    });

    if (!period) {
      throw new BadRequestException(
        'No se encontró el período académico.',
      );
    }

    return period;
  }
}

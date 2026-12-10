
import {
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateSubjectDto } from './dto/create-subject.dto';

@Injectable()
export class SubjectsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateSubjectDto) {
    const code = dto.code.trim().toUpperCase();

    const existing = await this.prisma.subject.findUnique({
      where: { code },
    });

    if (existing) {
      throw new ConflictException(
        'Ya existe una materia con ese código.',
      );
    }

    const subject = await this.prisma.subject.create({
      data: {
        code,
        name: dto.name.trim(),
        description: dto.description?.trim(),
        credits: dto.credits,
        enrollmentCost: dto.enrollmentCost,
        monthlyCost: dto.monthlyCost,
      },
    });

    return {
      ...subject,
      enrollmentCost: Number(subject.enrollmentCost),
      monthlyCost: Number(subject.monthlyCost),
      currency: 'MXN',
    };
  }

  async findAll() {
    const subjects = await this.prisma.subject.findMany({
      orderBy: { name: 'asc' },
      include: {
        _count: {
          select: { groups: true },
        },
      },
    });

    return subjects.map((subject) => ({
      ...subject,
      enrollmentCost: Number(subject.enrollmentCost),
      monthlyCost: Number(subject.monthlyCost),
      currency: 'MXN',
    }));
  }

  async findOne(id: string) {
    const subject = await this.prisma.subject.findUnique({
      where: { id },
      include: {
        _count: {
          select: { groups: true },
        },
      },
    });

    if (!subject) {
      throw new ConflictException('No se encontró la materia.');
    }

    return {
      ...subject,
      enrollmentCost: Number(subject.enrollmentCost),
      monthlyCost: Number(subject.monthlyCost),
      currency: 'MXN',
    };
  }
}

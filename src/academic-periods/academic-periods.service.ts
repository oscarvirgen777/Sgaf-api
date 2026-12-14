// Excepciones de NestJS para manejar errores de negocio
import {
  BadRequestException,  // 400: datos inválidos o recurso no encontrado
  ConflictException,    // 409: conflicto de datos (duplicados)
  Injectable,           // Marca la clase como proveedor inyectable por NestJS
} from '@nestjs/common';
// Servicio de Prisma (wrapper del PrismaClient, inyectable en todo el app)
import { PrismaService } from '../prisma/prisma.service';
// DTO de validación para la creación de períodos
import { CreateAcademicPeriodDto } from './dto/create-academic-period.dto';

// Servicio con la lógica de negocio de períodos académicos
@Injectable()
export class AcademicPeriodsService {
  // Inyección del cliente Prisma
  constructor(private readonly prisma: PrismaService) {}

  // Crea un nuevo período académico
  async create(dto: CreateAcademicPeriodDto) {
    // Convierte las fechas string (YYYY-MM-DD) a Date a medianoche UTC
    const startDate = new Date(`${dto.startDate}T00:00:00.000Z`);
    const endDate = new Date(`${dto.endDate}T00:00:00.000Z`);

    // Validación de negocio: la fecha de fin debe ser estrictamente posterior a la de inicio
    if (endDate <= startDate) {
      throw new BadRequestException(
        'La fecha de finalización debe ser posterior a la fecha de inicio.',
      );
    }

    // Verifica que no exista otro período con el mismo nombre (case-insensitive)
    const existingPeriod = await this.prisma.academicPeriod.findFirst({
      where: {
        name: {
          equals: dto.name.trim(),
          mode: 'insensitive',  // Búsqueda sin distinguir mayúsculas/minúsculas
        },
      },
    });

    // Si ya existe, devuelve 409 Conflict
    if (existingPeriod) {
      throw new ConflictException(
        'Ya existe un período académico con ese nombre.',
      );
    }

    // Crea el período en la BD
    return this.prisma.academicPeriod.create({
      data: {
        name: dto.name.trim(),
        startDate,
        endDate,
        maxCredits: dto.maxCredits,
      },
    });
  }

  // Lista todos los períodos ordenados por fecha de inicio (más recientes primero)
  async findAll() {
    return this.prisma.academicPeriod.findMany({
      orderBy: {
        startDate: 'desc',
      },
      // Incluye el conteo de grupos asociados a cada período
      include: {
        _count: {
          select: {
            groups: true,
          },
        },
      },
    });
  }

  // Busca un período por su ID
  async findOne(id: string) {
    const period = await this.prisma.academicPeriod.findUnique({
      where: { id },
      // También incluye el conteo de grupos
      include: {
        _count: {
          select: {
            groups: true,
          },
        },
      },
    });

    // Si no existe, lanza 400 (podría ser 404, pero se mantiene 400 por diseño)
    if (!period) {
      throw new BadRequestException(
        'No se encontró el período académico.',
      );
    }

    return period;
  }
}   
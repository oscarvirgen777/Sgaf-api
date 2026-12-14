// ============================================================
// IMPORTS
// ============================================================

// ConflictException → 409: "algo ya existe" o "estado inválido".
// ⚠️ Nota: en `findOne` se usa ConflictException para "no encontrado",
//    pero lo correcto sería NotFoundException (404). Ver comentario ahí.
import {
  ConflictException,
  Injectable,
} from '@nestjs/common';

// PrismaService: el "puente" entre tu código y la base de datos.
// Envuelve el cliente Prisma como singleton.
import { PrismaService } from '../prisma/prisma.service';

// DTO: define la estructura y validación de los datos de entrada.
// Ya viene validado por el controller (class-validator + ValidationPipe),
// así que aquí puedes confiar en que los campos tienen el formato esperado.
import { CreateSubjectDto } from './dto/create-subject.dto';

// ============================================================
// SERVICIO
// ============================================================

// @Injectable() → le dice a NestJS que puede instanciar esta clase
// y inyectarla donde se la pida (en el controller, en otros services).
@Injectable()
export class SubjectsService {

  // Inyección de dependencias:
  //   - prisma: acceso a la BD. Es un singleton (una sola instancia
  //     para toda la app), así que el "costo" de inyectarlo es cero.
  constructor(private readonly prisma: PrismaService) {}

  // ============================================================
  // CREAR MATERIA
  // ============================================================
  // POST /subjects
  //
  // Flujo:
  //   1. Normalizar el código (trim + uppercase).
  //   2. Verificar que NO exista ya una materia con ese código.
  //   3. Si existe → 409 Conflict.
  //   4. Si no existe → insertar en la BD.
  //   5. Devolver la materia creada con los montos como Number.
  async create(dto: CreateSubjectDto) {
    // El @Transform del DTO ya hizo toUpperCase, pero se repite
    // aquí como "defensa en profundidad" (belt and suspenders).
    // No es estrictamente necesario, pero no hace daño.
    const code = dto.code.trim().toUpperCase();

    // Verificar unicidad ANTES de insertar.
    // `findUnique` con `where: { code }` funciona porque la columna
    // `code` tiene constraint UNIQUE en el schema de Prisma.
    //
    // ⚠️ Alternativa más robusta: usar un try/catch con P2002
    //    (como en StudentsService.register). Esto evita una
    //    "condición de carrera" (race condition): si dos peticiones
    //    llegan al mismo tiempo con el mismo código, ambas pasan
    //    el `findUnique` (ninguna encuentra nada) y ambas intentan
    //    insertar → una fallará con P2002.
    //
    // Para un catálogo de materias (baja concurrencia), este
    // enfoque es aceptable. Para algo con más tráfico, usa P2002.
    const existing = await this.prisma.subject.findUnique({
      where: { code },
    });

    if (existing) {
      // 409: "ya existe". Mensaje amigable para el cliente.
      throw new ConflictException(
        'Ya existe una materia con ese código.',
      );
    }

    // Insertar en la BD.
    // `data` → los campos que se guardan.
    // `description?.trim()` → si es undefined (no lo envió el cliente),
    //   el `?.` evita el error y guarda null.
    const subject = await this.prisma.subject.create({
      data: {
        code,
        name: dto.name.trim(),
        description: dto.description?.trim(),  // opcional → null si no viene
        credits: dto.credits,
        enrollmentCost: dto.enrollmentCost,
        monthlyCost: dto.monthlyCost,
      },
    });

    // Prisma devuelve `enrollmentCost` y `monthlyCost` como `Decimal`
    // (tipo especial de la librería `decimal.js`).
    // `Number(...)` lo convierte a un número JS normal para que
    // JSON.stringify lo serialice correctamente.
    //
    // Se agrega `currency: 'MXN'` para que el frontend sepa
    // la moneda sin tener que asumirla.
    return {
      ...subject,
      enrollmentCost: Number(subject.enrollmentCost),
      monthlyCost: Number(subject.monthlyCost),
      currency: 'MXN',
    };
  }

  // ============================================================
  // CONSULTAR TODAS LAS MATERIAS
  // ============================================================
  // GET /subjects
  //
  // Devuelve el catálogo completo, ordenado alfabéticamente por nombre.
  // Incluye el conteo de grupos asociados a cada materia.
  async findAll() {
    const subjects = await this.prisma.subject.findMany({
      // Ordenar por nombre (A → Z).
      // Sin `orderBy`, el orden depende de la BD (no garantizado).
      orderBy: { name: 'asc' },

      // `_count` es una función agregada de Prisma.
      // `select: { groups: true }` → "cuántos registros en la tabla
      //   `groups` están relacionados con esta materia".
      //
      // Resultado: cada materia tendrá una propiedad `_count.groups`
      //   con un número (ej: 3 grupos asociados).
      //
      // Es útil para mostrar en el frontend:
      //   "Matemáticas I — 3 grupos activos"
      include: {
        _count: {
          select: { groups: true },
        },
      },
    });

    // Mapear para convertir Decimal → Number y agregar currency.
    // Se hace en el service (no en el controller) porque es
    // parte de la "forma" de los datos que el dominio produce.
    return subjects.map((subject) => ({
      ...subject,
      enrollmentCost: Number(subject.enrollmentCost),
      monthlyCost: Number(subject.monthlyCost),
      currency: 'MXN',
    }));
  }

  // ============================================================
  // CONSULTAR UNA MATERIA POR ID
  // ============================================================
  // GET /subjects/:id
  //
  // Busca una materia específica por su ID (UUID).
  // Si no existe → lanza excepción (debería ser 404).
  async findOne(id: string) {
    const subject = await this.prisma.subject.findUnique({
      where: { id },
      // Mismo `_count` que en findAll: cuántos grupos tiene.
      include: {
        _count: {
          select: { groups: true },
        },
      },
    });

    if (!subject) {
      // ⚠️ BUG POTENCIAL: se usa ConflictException (409) para
      //    "no encontrado", pero semánticamente lo correcto es
      //    NotFoundException (404).
      //
      //   404 → "lo que buscas no existe"
      //   409 → "hay un conflicto con el estado actual"
      //
      // Corrección:
      //   import { NotFoundException } from '@nestjs/common';
      //   throw new NotFoundException('No se encontró la materia.');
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
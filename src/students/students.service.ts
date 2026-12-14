// ============================================================
// IMPORTS
// ============================================================

// ConflictException → 409: "algo ya existe" o "estado inválido"
// NotFoundException   → 404: "lo que buscas no existe"
// Injectable          → le dice a NestJS que esta clase puede ser
//                       inyectada como dependencia en otros servicios
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

// bcrypt: librería para HASHEAR contraseñas.
// NUNCA guardes la contraseña en texto plano.
// `bcrypt.hash(password, 12)` → genera un hash irreversible.
// El "12" es el número de "rounds" (itersaciones); a mayor número,
// más lento es atacar el hash por fuerza bruta.
import * as bcrypt from 'bcrypt';

// randomBytes: genera bytes aleatorios criptográficamente seguros.
// Se usa aquí para crear un código de inscripción único.
import { randomBytes } from 'crypto';

// Prisma: cliente ORM (Object Relational Mapper).
// Prisma.PrismaClientKnownRequestError → error conocido de Prisma
//   (ej: P2002 = violación de unique constraint = "ya existe").
import { Prisma } from '../generated/prisma/client';

// PrismaService: envuelve el cliente Prisma y lo inyecta como
// singleton. Es el "puente" entre tu código y la base de datos.
import { PrismaService } from '../prisma/prisma.service';

// AuthService: se usa aquí para generar un token temporal
// que el estudiante usará para pagar su inscripción.
import { AuthService } from '../auth/auth.service';

// DTOs: definen la estructura y validación de los datos de entrada.
import { RegisterStudentDto } from './dto/register-student.dto';
import { QueryStudentsDto } from './dto/query-students.dto';

// ============================================================
// SERVICIO
// ============================================================

// @Injectable() → marca esta clase como "inyectable".
// NestJS la instanciará una vez (singleton) y la pasará a
// cualquiera que la pida en su constructor.
@Injectable()
export class StudentsService {

  // Inyección de dependencias:
  //   - prisma: acceso a la base de datos (TypeORM/Prisma).
  //   - authService: para generar tokens de pago temporal.
  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
  ) {}

  // ============================================================
  // UTILIDAD: Fecha actual en zona horaria de Sonora
  // ============================================================
  // ¿Por qué no usar simplemente `new Date()`?
  //   Porque `new Date()` devuelve la fecha en la zona del SERVIDOR.
  //   Si el servidor está en UTC o en otra zona, la fecha "de hoy"
  //   puede no coincidir con la de Sonora (ej: a las 00:30 UTC
  //   ya es "mañana" en Sonora).
  //
  // `America/Hermosillo` es la zona de Sonora (no cambia a horario
  // de verano; siempre UTC-7).
  //
  // `en-CA` da formato AAAA-MM-DD (ISO-like) que es fácil de parsear.
  //
  // El resultado es una fecha a medianoche UTC del "hoy" en Sonora.
  private getSonoraDate(): Date {
    // Descompone la fecha actual en partes (año, mes, día)
    // usando la zona horaria de Sonora.
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Hermosillo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());

    // Extrae cada parte como número.
    const year = Number(
      parts.find((part) => part.type === 'year')?.value,
    );
    const month = Number(
      parts.find((part) => part.type === 'month')?.value,
    );
    const day = Number(
      parts.find((part) => part.type === 'day')?.value,
    );

    // Construye una fecha a medianoche UTC.
    // Nota: `month - 1` porque JS usa 0-indexed (enero = 0).
    return new Date(Date.UTC(year, month - 1, day));
  }

  // ============================================================
  // REGISTRO PÚBLICO DE ESTUDIANTES
  // ============================================================
  // POST /students/register
  //
  // Flujo completo:
  //   1. Normaliza el email (minúsculas, sin espacios).
  //   2. Hashea la contraseña con bcrypt (12 rounds).
  //   3. Genera un código de inscripción único (ej: SGAF-A3F2B9C1).
  //   4. En una TRANSACCIÓN (todo o nada):
  //        a. Crea el User (estado: PENDING_APPROVAL).
  //        b. Crea el Tutor (datos del tutor que el estudiante reporta).
  //        c. Crea el Student (vincula User + Tutor + código).
  //        d. Crea la Obligation (deuda de inscripción: $2,000 MXN).
  //   5. Genera un token temporal de pago (para que el estudiante
  //      pueda pagar sin estar autenticado aún).
  //   6. Devuelve un resumen al cliente.
  //
  // Si CUALQUIER paso falla, la transacción se revierte:
  // no queda un user sin student, ni un student sin obligation.
  async register(dto: RegisterStudentDto) {
    // Normalizar: "  Juan@Ejemplo.COM  " → "juan@ejemplo.com"
    // Esto evita duplicados por mayúsculas o espacios.
    const normalizedEmail = dto.email.trim().toLowerCase();

    // Hashear la contraseña.
    // bcrypt.hash es asíncrono (por el costo computacional).
    // El resultado es algo como: "$2b$12$K7G..." (irreversible).
    const passwordHash = await bcrypt.hash(
      dto.password,
      12,
    );

    // Generar código de inscripción único.
    // randomBytes(4) → 4 bytes aleatorios → 8 caracteres hex.
    // Ej: "A3F2B9C1" → código final: "SGAF-A3F2B9C1"
    // El prefijo "SGAF" identifica el sistema/institución.
    const enrollmentCode = `SGAF-${randomBytes(4)
      .toString('hex')
      .toUpperCase()}`;

    try {
      // $transaction con callback: todo lo que esté dentro
      // se ejecuta ATÓMICAMENTE. Si una query falla, todas
      // se revierten (rollback). Es como un "todo o nada".
      const result = await this.prisma.$transaction(
        async (tx) => {
          // `tx` es una "transacción" de Prisma.
          // Se usa en vez de `this.prisma` para que todas las
          // operaciones participen de la misma transacción.

          // --- 1. CREAR EL USUARIO ---
          // El user es la cuenta de acceso (email + password).
          // status: 'PENDING_APPROVAL' → no puede hacer nada
          //   hasta que un admin/recepcionista lo apruebe.
          const user = await tx.user.create({
            data: {
              email: normalizedEmail,
              passwordHash,
              firstName: dto.firstName.trim(),
              lastName: dto.lastName.trim(),
              phone: dto.phone?.trim() || null,  // teléfono opcional
              role: 'STUDENT',                    // rol fijo: es estudiante
              status: 'PENDING_APPROVAL',         // pendiente de aprobación
            },
            // `select` → solo devuelvo estos campos (no el passwordHash).
            // Es una buena práctica: no exponer datos sensibles.
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
              role: true,
              status: true,
            },
          });

          // --- 2. CREAR EL TUTOR ---
          // El tutor es la persona que el estudiante reporta
          // (ej: padre, madre, apoderado). No tiene cuenta propia.
          const tutor = await tx.tutor.create({
            data: {
              firstName: dto.tutorFirstName.trim(),
              lastName: dto.tutorLastName.trim(),
              email: dto.tutorEmail?.trim().toLowerCase() || null,
              phone: dto.tutorPhone.trim(),
            },
          });

          // --- 3. CREAR EL ESTUDIANTE ---
          // La tabla "student" es el "puente" entre user y tutor.
          // Aquí se guarda el código de inscripción único.
          const student = await tx.student.create({
            data: {
              userId: user.id,
              tutorId: tutor.id,
              enrollmentCode,
            },
          });

          // --- 4. CREAR LA OBLIGACIÓN DE PAGO ---
          // Una "obligation" es una deuda pendiente.
          // El estudiante debe pagar $2,000 MXN para activar su cuenta.
          // dueDate = hoy (en zona de Sonora) → vence hoy.
          const obligation = await tx.obligation.create({
            data: {
              studentId: student.id,
              category: 'ENROLLMENT',              // tipo: inscripción
              description: 'Pago de inscripción inicial',
              amount: 2000,                        // importe en MXN
              dueDate: this.getSonoraDate(),       // vence hoy
              status: 'PENDING',                   // pendiente de pago
            },
          });

          // Devolver todo lo creado para usarlo después de la transacción.
          return {
            user,
            student,
            tutor,
            obligation,
          };
        },
      );

      // --- 5. GENERAR TOKEN DE PAGO TEMPORAL ---
      // Este token permite al estudiante pagar su inscripción
      // SIN tener que iniciar sesión (aún no está aprobado).
      // Es un JWT con vida corta y propósito específico.
      const paymentAccess =
        await this.authService.createRegistrationPaymentToken(
          result.user.id,
        );

      // --- 6. RESPUESTA AL CLIENTE ---
      // Se devuelve un resumen limpio (sin passwordHash, sin IDs internos).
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
            amount: Number(result.obligation.amount),  // Prisma devuelve Decimal; convertimos a Number
            currency: 'MXN',
            status: result.obligation.status,
            description: result.obligation.description,
          },
          paymentAccess,  // token para pagar
        },
      };
    } catch (error) {
      // P2002 = "Unique constraint failed" en Prisma.
      // Ocurre cuando intentas insertar un email que ya existe
      // (la columna email tiene constraint UNIQUE en la BD).
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // Devolver 409 con un mensaje amigable al cliente.
        throw new ConflictException(
          'Ya existe una cuenta con ese correo electrónico.',
        );
      }

      // Si es otro error (DB caída, timeout, etc.),
      // lo re-lanzamos tal cual para que NestJS lo maneje.
      throw error;
    }
  }

  // ============================================================
  // APROBACIÓN DE ESTUDIANTES
  // ============================================================
  // POST /students/:id/approve
  //
  // Lógica de negocio:
  //   1. Buscar al estudiante (con su user, obligations y payments).
  //   2. Verificar que exista.
  //   3. Verificar que esté en estado PENDING_APPROVAL.
  //   4. Verificar que la obligación de inscripción tenga
  //      pagos APROBADOS que sumen >= el importe total.
  //   5. Cambiar el estado a ACTIVE (con protección contra
  //      condiciones de carrera).
  //
  // Todo dentro de una transacción: si algo falla, no cambia nada.
  async approveStudent(studentId: string) {
    return this.prisma.$transaction(async (tx) => {

      // --- 1. BUSCAR AL ESTUDIANTE ---
      // `include` → "JOIN" en términos SQL. Trae relaciones
      // completas en una sola query.
      const student = await tx.student.findUnique({
        where: {
          id: studentId,
        },
        include: {
          // El user asociado (cuenta de acceso).
          user: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
              status: true,
            },
          },
          // Las obligaciones de inscripción que YA ESTÉN PAGADAS.
          // `where` dentro de `include` filtra la relación.
          obligations: {
            where: {
              category: 'ENROLLMENT',
              status: 'PAID',
            },
            // Dentro de cada obligación, solo los pagos APROBADOS.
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

      // --- 2. ¿EXISTE? ---
      if (!student) {
        throw new NotFoundException(
          'Estudiante no encontrado.',
        );
      }

      // --- 3. ¿ESTÁ EN ESTADO PENDING? ---
      // Si ya está ACTIVE o REJECTED, no se puede re-aprobar.
      if (student.user.status !== 'PENDING_APPROVAL') {
        throw new ConflictException(
          'La cuenta no está pendiente de aprobación.',
        );
      }

      // --- 4. ¿SE PAGÓ LA INSCRIPCIÓN COMPLETAMENTE? ---
      // Recorre las obligaciones de inscripción y verifica que
      // la suma de pagos aprobados >= el importe de la obligación.
      //
      // Ejemplo:
      //   Obligation: amount = 2000
      //   Payments aprobados: 1000 + 1000 = 2000 ✓
      //   Payments aprobados: 1500 = 1500 < 2000 ✗
      const hasApprovedPayment = student.obligations.some(
        (obligation) => {
          // Suma todos los pagos aprobados de esta obligación.
          const approvedAmount = obligation.payments.reduce(
            (total, payment) =>
              total + Number(payment.amount),
            0,
          );

          // ¿La suma cubre el importe total?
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

      // --- 5. CAMBIAR ESTADO A ACTIVE ---
      // ⚠️ TRUCO DE "OPTIMISTIC LOCKING" (bloqueo optimista):
      //
      // En vez de hacer `update({ where: { id }, data: { status } })`,
      // usamos `updateMany` con una condición extra:
      //   where: { id: ..., status: 'PENDING_APPROVAL' }
      //
      // Esto protege contra CONDICIONES DE CARRERA:
      //   Si DOS admins aprueban al mismo estudiante al mismo tiempo,
      //   el primero cambia PENDING → ACTIVE.
      //   El segundo intenta PENDING → ACTIVE, pero ya NO está
      //   en PENDING (es ACTIVE), así que `updated.count` = 0.
      //
      // Es como decir: "solo actualiza SI sigue en el estado
      // que espero". Si no, alguien más lo hizo antes.
      const updated = await tx.user.updateMany({
        where: {
          id: student.userId,
          status: 'PENDING_APPROVAL',  // ← condición de seguridad
        },
        data: {
          status: 'ACTIVE',
        },
      });

      // Si count !== 1, significa que alguien más ya lo procesó.
      if (updated.count !== 1) {
        throw new ConflictException(
          'La cuenta ya fue procesada por otro usuario.',
        );
      }

      // Devolver el resultado.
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

  // ============================================================
  // CONSULTA DE ESTUDIANTES (con filtros, búsqueda y paginación)
  // ============================================================
  // GET /students?page=1&limit=10&search=Juan&status=ACTIVE
  //
  // Construye una query dinámica:
  //   - `status` → filtra por estado del user (ACTIVE, PENDING, etc.)
  //   - `search` → busca en código, nombre, apellido o email
  //   - `page` / `limit` → paginación
  async findAll(query: QueryStudentsDto) {
    // Valores por defecto si el cliente no los envía.
    const page = query.page ?? 1;    // ?? = "nullish coalescing" (si es null/undefined, usa 1)
    const limit = query.limit ?? 10;
    const search = query.search?.trim();

    // Array de condiciones que se combinarán con AND.
    // Cada condición es un filtro adicional.
    const conditions: Prisma.StudentWhereInput[] = [];

    // --- FILTRO POR ESTADO ---
    // Solo se agrega si el cliente envió el parámetro `status`.
    // `user: { is: { status: ... } }` → "donde el user asociado
    //   tiene este estado" (es un JOIN implícito).
    if (query.status) {
      conditions.push({
        user: {
          is: {
            status: query.status as Prisma.UserWhereInput['status'],
            // `as` → cast de TypeScript (el DTO lo trae como string,
            // pero Prisma espera un enum específico).
          },
        },
      });
    }

    // --- BÚSQUEDA TEXTUAL ---
    // Busca en 4 campos a la vez (OR = "cualquiera de estos").
    // `mode: 'insensitive'` → no distingue mayúsculas/minúsculas.
    // `contains` → "contiene" (no es exacto, es parcial).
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

    // Combinar todas las condiciones con AND.
    // Ej: si hay status Y search → ambos deben cumplirse.
    const where: Prisma.StudentWhereInput = {
      AND: conditions,
    };

    // --- EJECUTAR DOS QUERIES EN PARALELO ---
    // $transaction con ARRAY (no callback) → ejecuta ambas queries
    // de forma atómica pero sin necesidad de rollback (son solo lecturas).
    // Ventaja: ambas se ejecutan en el mismo "snapshot" de la BD,
    // así `total` y `students` son consistentes entre sí.
    const [students, total] = await this.prisma.$transaction([
      // Query 1: los estudiantes de esta página.
      this.prisma.student.findMany({
        where,
        // Paginación:
        //   skip = cuántos saltar (página anterior)
        //   take = cuántos traer (tamaño de página)
        //   Ej: page=2, limit=10 → skip=10, take=10
        skip: (page - 1) * limit,
        take: limit,
        // Ordenar por fecha de creación (más recientes primero).
        orderBy: {
          createdAt: 'desc',
        },
        // Incluir relaciones (JOINs).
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

      // Query 2: el TOTAL de estudiantes que cumplen el filtro.
      // Se usa para calcular el número de páginas.
      this.prisma.student.count({
        where,
      }),
    ]);

    // --- RESPUESTA ---
    // Se mapea para formatear los datos antes de enviarlos.
    return {
      data: students.map((student) => ({
        id: student.id,
        enrollmentCode: student.enrollmentCode,
        createdAt: student.createdAt,
        user: student.user,
        tutor: student.tutor,
        // Convertir amount de Decimal (Prisma) a Number (JSON).
        obligations: student.obligations.map((obligation) => ({
          ...obligation,
          amount: Number(obligation.amount),
          currency: 'MXN',
        })),
      })),
      // Datos de paginación para el frontend (renderizar "página 1 de 5").
      pagination: {
        total,                          // total de registros que cumplen el filtro
        page,                           // página actual
        limit,                          // tamaño de página
        totalPages: Math.ceil(total / limit),  // total de páginas
      },
    };
  }
}   
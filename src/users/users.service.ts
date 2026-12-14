// ============================================================
// IMPORTS
// ============================================================

// BadRequestException  → 400: "los datos que enviaste son inválidos"
// ConflictException    → 409: "hay un conflicto con el estado actual"
// NotFoundException     → 404: "lo que buscas no existe"
// Injectable           → le dice a NestJS que puede instanciar e inyectar esta clase
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

// bcrypt: hashea contraseñas. 12 rounds = nivel de seguridad estándar.
// El hash es irreversible: no se puede "deshacer" para obtener la contraseña.
import * as bcrypt from 'bcrypt';

// PrismaService: acceso a la base de datos (singleton).
import { PrismaService } from '../prisma/prisma.service';

// DTO: define la estructura y validación de los datos de entrada.
// Ya viene validado por ValidationPipe en el controller,
// pero aquí se hace validación ADICIONAL (defensa en profundidad).
import { CreateUserDto } from './dto/create-user.dto';

// ============================================================
// SERVICIO
// ============================================================

// @Injectable() → NestJS puede instanciar esta clase e inyectarla
// donde se la pida (en el controller, en otros services).
@Injectable()
export class UsersService {

  // Inyección de dependencias: solo necesita acceso a la BD.
  // No necesita AuthService ni otros services (a diferencia de StudentsService).
  constructor(
    private readonly prisma: PrismaService,
  ) {}

  // ============================================================
  // CREAR USUARIO INTERNO (ADMIN, RECEPTIONIST, TEACHER)
  // ============================================================
  // POST /users
  //
  // Flujo:
  //   1. Normalizar email.
  //   2. Validar campos específicos de TEACHER (defensa en profundidad).
  //   3. Hashear contraseña.
  //   4. Validar fecha de contratación (formato + no futura).
  //   5. Insertar en BD (con nested create para teacher si aplica).
  //   6. Si email duplicado → 409.
  async create(dto: CreateUserDto) {
    // Normalizar: "  Admin@SGAF.COM  " → "admin@sgaf.com"
    // Evita duplicados por mayúsculas o espacios.
    const normalizedEmail = dto.email.trim().toLowerCase();

    // ------------------------------------------------------------
    // VALIDACIÓN DE CAMPOS DE DOCENTE (defensa en profundidad)
    // ------------------------------------------------------------
    // ⚠️ Esto es REDUNDANTE con el DTO (@ValidateIf ya lo valida).
    // ¿Por qué está aquí?
    //
    //   Es "defensa en profundidad" (defense in depth):
    //   - El DTO valida en el controller (capa 1).
    //   - El Service valida de nuevo (capa 2).
    //
    //   Si alguien llama al service directamente (ej: desde otro
    //   service, desde un test, o desde un script), la validación
    //   del DTO NO se ejecuta. Esta validación en el service
    //   actúa como "red de seguridad".
    //
    //   Es una práctica defensiva, no estrictamente necesaria
    //   si el service solo se llama desde el controller.
    if (
      dto.role === 'TEACHER' &&
      (!dto.specialty || !dto.hireDate)
    ) {
      // 409: "el estado de los datos no permite esta operación".
      // (Podría ser 400, pero 409 comunica "conflicto con requisitos").
      throw new ConflictException(
        'Los docentes necesitan especialidad y fecha de contratación.',
      );
    }

    // Hashear la contraseña (12 rounds de bcrypt).
    // El resultado es irreversible: "$2b$12$abc..."
    const passwordHash = await bcrypt.hash(dto.password, 12);

    // ------------------------------------------------------------
    // VALIDACIÓN DE FECHA DE CONTRATACIÓN (solo TEACHER)
    // ------------------------------------------------------------
    // El DTO ya valida con @IsDateString({ strict: true }),
    // pero aquí se hace una validación MÁS ESTRICTA:
    //   1. ¿El formato es exactamente YYYY-MM-DD?
    //   2. ¿Es una fecha REAL (no 2026-13-45)?
    //   3. ¿Es una fecha en el PASADO (no futura)?
    if (dto.role === 'TEACHER') {

      // --- 1. FORMATO EXACTO ---
      // Regex: /^\d{4}-\d{2}-\d{2}$/
      //   \d{4} → exactamente 4 dígitos (año)
      //   -     → guion literal
      //   \d{2} → exactamente 2 dígitos (mes)
      //   -     → guion literal
      //   \d{2} → exactamente 2 dígitos (día)
      //
      // Acepta: "2026-12-07" ✓
      // Rechaza: "2026/12/07", "07-12-2026", "2026-1-7" ✗
      const datePattern = /^\d{4}-\d{2}-\d{2}$/;

      if (!datePattern.test(dto.hireDate!)) {
        throw new BadRequestException(
          'La fecha de contratación debe tener formato YYYY-MM-DD.',
        );
      }

      // --- 2. ¿ES UNA FECHA REAL? ---
      // Convertir a Date y verificar que no sea "Invalid Date".
      // `new Date("2026-13-45")` → Invalid Date (mes 13 no existe).
      const hireDate = new Date(`${dto.hireDate}T00:00:00.000Z`);

      // `Number.isNaN(hireDate.getTime())` → true si es Invalid Date.
      //
      // `hireDate.toISOString().slice(0, 10) !== dto.hireDate`
      //   → "ROUNDTRIP CHECK": convertir a Date y de vuelta a string,
      //     y verificar que da el mismo resultado.
      //   Esto captura fechas "inválidas" que JS no rechaza pero
      //   que no tienen sentido (ej: algunos edge cases de timezone).
      //
      //   Ejemplo:
      //     "2026-02-30" → JS lo "ajusta" a "2026-03-02"
      //     toISOString().slice(0,10) = "2026-03-02" ≠ "2026-02-30" → ✗
      if (
        Number.isNaN(hireDate.getTime()) ||
        hireDate.toISOString().slice(0, 10) !== dto.hireDate
      ) {
        throw new BadRequestException(
          'La fecha de contratación no es válida.',
        );
      }

      // --- 3. ¿NO ES FUTURE? ---
      // Obtener "hoy" en zona de Sonora (America/Hermosillo, UTC-7).
      // `en-CA` da formato AAAA-MM-DD (fácil de comparar como string).
      const today = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Hermosillo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());

      // Comparación de strings en formato YYYY-MM-DD funciona
      // correctamente como comparación cronológica:
      //   "2026-12-15" > "2026-12-14" → true (es futura)
      //   "2026-12-07" > "2026-12-14" → false (es pasada)
      if (dto.hireDate > today) {
        throw new BadRequestException(
          'La fecha de contratación no puede ser futura.',
        );
      }
    }

    // ------------------------------------------------------------
    // INSERTAR EN LA BASE DE DATOS
    // ------------------------------------------------------------
    try {
      const user = await this.prisma.user.create({
        data: {
          email: normalizedEmail,
          passwordHash,
          firstName: dto.firstName.trim(),
          lastName: dto.lastName.trim(),
          phone: dto.phone?.trim(),  // opcional → null si no viene
          role: dto.role,
          status: 'ACTIVE',  // los usuarios internos nacen activos

          // ------------------------------------------------------------
          // NESTED CREATE (creación anidada)
          // ------------------------------------------------------------
          // ⭐ El operador de spread condicional:
          //   ...(condition ? { ... } : {})
          //
          // Si role === 'TEACHER' → se expande el objeto con la
          //   propiedad `teacher` (crea un registro en la tabla
          //   `teacher` y lo vincula al user).
          //
          // Si role !== 'TEACHER' → se expande `{}` (nada).
          //   No se intenta crear un registro `teacher`.
          //
          // Es el equivalente a:
          //   if (dto.role === 'TEACHER') {
          //     data.teacher = { create: { ... } };
          //   }
          //
          // Pero en una sola expresión, más compacto.
          //
          // `teacher: { create: { ... } }` es un "nested write" de
          // Prisma: crea el registro hijo y establece la relación
          // en una sola query (no necesita dos `create` separados).
          ...(dto.role === 'TEACHER'
            ? {
                teacher: {
                  create: {
                    specialty: dto.specialty!.trim(),
                    hireDate: new Date(dto.hireDate!),
                    // ⚠️ Nota: aquí se usa `new Date(dto.hireDate!)`
                    //    directamente (sin el "T00:00:00.000Z").
                    //    Esto puede causar un desfase de un día
                    //    dependiendo de la zona horaria del servidor.
                    //    Lo más seguro sería:
                    //    new Date(`${dto.hireDate}T00:00:00.000Z`)
                  },
                },
              }
            : {}),
        },

        // `select` → solo devolver estos campos (no el passwordHash).
        // Incluye la relación `teacher` (será null si no es TEACHER).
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
      // ------------------------------------------------------------
      // MANEJO DE ERROR P2002 (email duplicado)
      // ------------------------------------------------------------
      // P2002 = "Unique constraint failed" en Prisma.
      // Ocurre cuando la columna `email` (UNIQUE) ya tiene ese valor.
      //
      // ⚠️ DIFERENCIA con StudentsService:
      //   En StudentsService se usó:
      //     error instanceof Prisma.PrismaClientKnownRequestError
      //
      //   Aquí se usa un chequeo más genérico:
      //     typeof error === 'object' && 'code' in error && error.code === 'P2002'
      //
      //   Ambos funcionan. El de aquí es más "defensivo" (no depende
      //   de importar la clase de Prisma), pero menos explícito.
      //   El de StudentsService es más "tipado" (TypeScript sabe
      //   exactamente qué tipo de error es).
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

      // Si es otro error (DB caída, timeout, etc.), re-lanzar.
      throw error;
    }
  }

  // ============================================================
  // SUSPENDER ADMINISTRATIVAMENTE A UN ESTUDIANTE
  // ============================================================
  // PATCH /users/:id/suspend
  //
  // Flujo:
  //   1. Validar el motivo (mínimo 5, máximo 500 chars).
  //   2. Buscar al usuario.
  //   3. Verificar que sea STUDENT (no se suspende personal).
  //   4. Verificar que esté en estado ACTIVE o SUSPENDED_FOR_DEBT.
  //   5. Cambiar estado a SUSPENDED_ADMINISTRATIVE + guardar motivo.
  //
  // ⚠️ El DTO (SuspendUserDto) ya valida `reason`, pero aquí se
  //    repite (defensa en profundidad, mismo patrón que en create).
  async suspendStudent(userId: string, reason: string) {
    // Normalizar el motivo (quitar espacios sobrantes).
    const normalizedReason = reason?.trim();

    // Validación redundante con el DTO (defensa en profundidad).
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

    // Buscar al usuario por ID.
    // `select` → solo traer lo necesario (id, role, status).
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        status: true,
      },
    });

    // ¿Existe?
    if (!user) {
      throw new NotFoundException(
        'No se encontró el usuario.',
      );
    }

    // ¿Es estudiante?
    // ⚠️ Este endpoint solo aplica a STUDENT.
    //    No se puede "suspender administrativamente" a un
    //    ADMIN, RECEPTIONIST o TEACHER por este endpoint.
    //    (Para eso habría otro flujo: desactivar la cuenta).
    if (user.role !== 'STUDENT') {
      throw new BadRequestException(
        'La suspensión administrativa de este módulo solo aplica a alumnos.',
      );
    }

    // ¿Está en un estado que PERMITE ser suspendido?
    //
    // Máquina de estados:
    //   ACTIVE                  → SUSPENDED_ADMINISTRATIVE ✓
    //   SUSPENDED_FOR_DEBT      → SUSPENDED_ADMINISTRATIVE ✓
    //   SUSPENDED_ADMINISTRATIVE→ ✗ (ya está suspendido)
    //   PENDING_APPROVAL        → ✗ (aún no está activo)
    //
    // ¿Por qué permite desde SUSPENDED_FOR_DEBT?
    //   Un alumno puede estar suspendido por adeudo Y recibir
    //   una suspensión administrativa al mismo tiempo.
    //   La administrativa "sobrescribe" la de adeudo
    //   (se guarda el motivo, y al reactivar se verifica
    //   si aún tiene adeudo para volver a SUSPENDED_FOR_DEBT).
    if (
      user.status !== 'ACTIVE' &&
      user.status !== 'SUSPENDED_FOR_DEBT'
    ) {
      throw new ConflictException(
        'El alumno no tiene un estado que permita esta suspensión.',
      );
    }

    // Actualizar el estado y guardar el motivo.
    const updatedUser = await this.prisma.user.update({
      where: { id: userId },
      data: {
        status: 'SUSPENDED_ADMINISTRATIVE',
        administrativeSuspensionReason: normalizedReason,
        // El motivo se guarda en la BD para auditoría:
        // "¿por qué fue suspendido? ¿quién lo hizo? ¿cuándo?"
      },
      // Devolver los campos relevantes (sin passwordHash).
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

  // ============================================================
  // REACTIVAR ESTUDIANTE (retirar suspensión administrativa)
  // ============================================================
  // PATCH /users/:id/reactivate
  //
  // Flujo:
  //   1. Buscar al usuario (con sus obligaciones vencidas).
  //   2. Verificar que exista.
  //   3. Verificar que sea STUDENT.
  //   4. Verificar que esté en SUSPENDED_ADMINISTRATIVE.
  //   5. Verificar si tiene adeudos vencidos (OVERDUE).
  //   6. Cambiar estado:
  //        - Si tiene adeudo vencido → SUSPENDED_FOR_DEBT
  //        - Si no tiene           → ACTIVE
  //   7. Limpiar el motivo de suspensión.
  //
  // ⭐ Lo interesante: la reactivación es "inteligente".
  //    No siempre devuelve a ACTIVE: si el alumno tiene
  //    obligaciones vencidas, lo deja en SUSPENDED_FOR_DEBT.
  //    Es como decir: "le quito la suspensión administrativa,
  //    pero si debe dinero, sigue suspendido por eso".
  async reactivateStudent(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        status: true,
        // Incluir obligaciones VENCIDAS (OVERDUE) para verificar
        // si el alumno tiene adeudos pendientes.
        //
        // `where: { status: 'OVERDUE' }` → solo las vencidas.
        // `take: 1` → solo necesito saber si EXISTE al menos una.
        //   No necesito todas (ahorra memoria y tiempo).
        //   Si el array tiene 1 elemento → tiene adeudo.
        //   Si el array está vacío → no tiene.
        student: {
          select: {
            obligations: {
              where: { status: 'OVERDUE' },
              select: { id: true },
              take: 1,  // ← solo 1 (eficiencia: no cargar todas)
            },
          },
        },
      },
    });

    // ¿Existe?
    if (!user) {
      throw new NotFoundException(
        'No se encontró el usuario.',
      );
    }

    // ¿Es estudiante?
    if (user.role !== 'STUDENT') {
      throw new BadRequestException(
        'La reactivación de este módulo solo aplica a alumnos.',
      );
    }

    // ¿Está en SUSPENDED_ADMINISTRATIVE?
    // Si está en otro estado (ACTIVE, SUSPENDED_FOR_DEBT, PENDING),
    // no tiene sentido "reactivarlo" (no tiene suspensión admin).
    if (user.status !== 'SUSPENDED_ADMINISTRATIVE') {
      throw new ConflictException(
        'El alumno no tiene una suspensión administrativa activa.',
      );
    }

    // ------------------------------------------------------------
    // VERIFICAR ADEUDOS VENCIDOS
    // ------------------------------------------------------------
    // `user.student?.obligations` → puede ser undefined si el
    //   estudiante no tiene relación (aunque en la práctica siempre
    //   la tiene). El `?.` y `?? 0` lo manejan.
    //
    // Si `obligations.length > 0` → hay al menos una obligación
    // vencida → el alumno NO puede volver a ACTIVE.
    const hasOverdueDebt =
      (user.student?.obligations.length ?? 0) > 0;

    // ------------------------------------------------------------
    // ACTUALIZAR ESTADO
    // ------------------------------------------------------------
    const updatedUser = await this.prisma.user.update({
      where: { id: userId },
      data: {
        // ⭐ Decisión condicional:
        //   - Si tiene adeudo vencido → SUSPENDED_FOR_DEBT
        //     (se retiró la suspensión admin, pero sigue
        //      suspendido por la deuda)
        //   - Si no tiene → ACTIVE
        //     (está todo limpio, puede usar la cuenta)
        status: hasOverdueDebt
          ? 'SUSPENDED_FOR_DEBT'
          : 'ACTIVE',

        // Limpiar el motivo (ya no aplica).
        // Poner null borra el dato de la BD.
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

    // Mensaje diferente según el resultado:
    //   - Si sigue suspendido por deuda → avisar al admin.
    //   - Si quedó activo → confirmación normal.
    return {
      message: hasOverdueDebt
        ? 'Se retiró la suspensión administrativa, pero el alumno continúa suspendido por adeudos vencidos.'
        : 'La cuenta del alumno fue reactivada correctamente.',
      user: updatedUser,
    };
  }
}   
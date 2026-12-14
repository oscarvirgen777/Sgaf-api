// ============================================================
// IMPORTS
// ============================================================

// class-transformer:
//   @Transform → "pre-procesador" que modifica el valor ANTES de validar.
//   Aquí se usa para normalizar strings (trim, toLowerCase).
import { Transform } from 'class-transformer';

// @nestjs/swagger: documentación automática en Swagger UI.
import {
  ApiProperty,         // Campo OBLIGATORIO (aparece marcado en Swagger)
  ApiPropertyOptional, // Campo OPCIONAL (aparece con "(optional)")
} from '@nestjs/swagger';

// class-validator: validadores que se ejecutan DESPUÉS del @Transform.
// Si alguno falla → 400 Bad Request automáticamente.
import {
  IsDateString,  // Debe ser una fecha válida (formato ISO: "2026-12-07")
  IsEmail,       // Debe ser un email válido (contiene @ y dominio)
  IsIn,          // Debe ser uno de los valores permitidos (lista blanca)
  IsNotEmpty,    // No puede ser "" (vacío)
  IsOptional,    // Si es null/undefined, se SALTAN los otros validadores
  IsString,      // Debe ser un string
  MaxLength,     // Longitud máxima de string
  MinLength,     // Longitud mínima de string
  ValidateIf,    // ⭐ VALIDACIÓN CONDICIONAL: solo valida SI se cumple una condición
} from 'class-validator';

// ============================================================
// DTO: CreateUserDto
// ============================================================
// Este DTO se usa para crear usuarios INTERNOS (no estudiantes).
// Es decir: ADMINs, RECEPCIONISTAs y TEACHERS.
//
// Los estudiantes se registran con RegisterStudentDto (público).
// Este DTO lo usa un ADMIN para crear cuentas del personal.
//
// ⭐ Lo más interesante de este DTO es @ValidateIf:
//   Permite que ciertos campos sean OBLIGATORIOS solo para
//   un rol específico (TEACHER), y opcionales para los demás.
//
//   Ejemplo:
//     - Crear un RECEPTIONIST → no necesita specialty ni hireDate.
//     - Crear un TEACHER      → SÍ necesita specialty (y hireDate).
//
// Sin @ValidateIf, tendrías que:
//   a) Hacer dos DTOs distintos (CreateTeacherDto, CreateStaffDto), O
//   b) Validar manualmente en el service (menos limpio).
//
// @ValidateIf es la solución intermedia: un solo DTO con reglas
// condicionales.
export class CreateUserDto {

  // ------------------------------------------------------------
  // email: "recepcion@sgaf.com"
  // ------------------------------------------------------------
  // Correo electrónico del usuario.
  //
  // @Transform: normaliza a minúsculas y quita espacios.
  //   "  Recepcion@SGAF.COM  " → "recepcion@sgaf.com"
  //   Esto evita duplicados por mayúsculas.
  //
  // @IsEmail(): valida que sea un email con formato correcto.
  //   "abc" → 400 | "abc@dominio.com" → ✓
  //
  // @MaxLength(254): el estándar RFC 5321 limita el email a 254 chars.
  @ApiProperty({ example: 'recepcion@sgaf.com' })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email: string;

  // ------------------------------------------------------------
  // password: "Password123"
  // ------------------------------------------------------------
  // Contraseña del usuario.
  //
  // @MinLength(8): mínimo 8 caracteres (requisito de seguridad básico).
  // @MaxLength(72): ⚠️ Este número NO es arbitrario.
  //
  //   bcrypt tiene un límite de 72 BYTES de entrada.
  //   Si la contraseña supera 72 bytes, bcrypt la TRUNCA
  //   silenciosamente (no da error, simplemente ignora el resto).
  //
  //   Ejemplo problemático:
  //     "ContraseñaMuyLarga12345678901234567890123456789012345678901234567890"
  //     → bcrypt solo hashea los primeros 72 bytes.
  //     → Dos contraseñas que difieren después del byte 72
  //       tendrían el MISMO hash (colisión involuntaria).
  //
  //   Al limitar a 72 en el DTO, evitamos ese problema.
  //
  // Nota: aquí NO se hashea. El hasheo (bcrypt.hash) se hace
  //   en el SERVICE, no en el DTO.
  @ApiProperty({ example: 'Password123', minLength: 8 })
  @IsString()
  @MinLength(8)
  @MaxLength(72)  // ← límite de bcrypt
  password: string;

  // ------------------------------------------------------------
  // firstName: "María"
  // ------------------------------------------------------------
  // Nombre(s) del usuario.
  // @Transform: quita espacios sobrantes ("  María  " → "María").
  @ApiProperty({ example: 'María' })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  firstName: string;

  // ------------------------------------------------------------
  // lastName: "López"
  // ------------------------------------------------------------
  // Apellido(s) del usuario.
  @ApiProperty({ example: 'López' })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  lastName: string;

  // ------------------------------------------------------------
  // phone?: "6441234567"
  // ------------------------------------------------------------
  // Teléfono opcional.
  //
  // @IsOptional() → si no viene (o es null/undefined), se saltan
  //   los demás validadores. El usuario puede no tener teléfono.
  //
  // Si SÍ viene, debe ser un string no vacío de máx 20 caracteres.
  // (20 cubre números internacionales con +: "+52 644 123 4567")
  @ApiPropertyOptional({ example: '6441234567' })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  phone?: string;  // ← `?` = opcional en TypeScript

  // ------------------------------------------------------------
  // role: 'ADMIN' | 'RECEPTIONIST' | 'TEACHER'
  // ------------------------------------------------------------
  // Rol del usuario. Es un ENUM (lista cerrada de valores).
  //
  // ⚠️ Nota: 'STUDENT' NO está en la lista porque los estudiantes
  //   se registran solos (RegisterStudentDto). Este DTO es solo
  //   para crear personal interno.
  //
  // @IsIn([...]) → "lista blanca": el valor DEBE ser uno de esos
  //   tres. Si el cliente envía "SUPERUSER" → 400.
  //
  // El tipo TypeScript ('ADMIN' | 'RECEPTIONIST' | 'TEACHER')
  //   es un "union type": solo permite esos tres strings.
  //   Da seguridad en compile-time además de la validación en runtime.
  @ApiProperty({
    enum: ['ADMIN', 'RECEPTIONIST', 'TEACHER'],
    example: 'RECEPTIONIST',
  })
  @IsIn(['ADMIN', 'RECEPTIONIST', 'TEACHER'])
  role: 'ADMIN' | 'RECEPTIONIST' | 'TEACHER';

  // ------------------------------------------------------------
  // specialty?: "Matemáticas"
  // ------------------------------------------------------------
  // ⭐ ESTE ES EL CAMPO CONDICIONAL.
  //
  // @ValidateIf((user) => user.role === 'TEACHER')
  //   → "Solo valida este campo SI el rol es TEACHER".
  //
  // ¿Qué pasa en cada caso?
  //
  //   Crear un ADMIN:
  //     role = 'ADMIN'
  //     specialty = no viene (o viene vacío)
  //     → @ValidateIf evalúa: 'ADMIN' === 'TEACHER' → FALSE
  //     → Se SALTAN @IsString, @IsNotEmpty, @MaxLength
  //     → ✓ No hay error.
  //
  //   Crear un TEACHER:
  //     role = 'TEACHER'
  //     specialty = "Matemáticas"
  //     → @ValidateIf evalúa: 'TEACHER' === 'TEACHER' → TRUE
  //     → Se ejecutan @IsString, @IsNotEmpty, @MaxLength
  //     → Si specialty viene vacío → 400 ✗
  //
  //     role = 'TEACHER'
  //     specialty = no viene
  //     → @ValidateIf evalúa: TRUE
  //     → @IsString() falla (undefined no es string) → 400 ✗
  //
  // ⚠️ IMPORTANTE: @ValidateIf debe ir ANTES de los otros
  //    validadores. Si va después, no sirve de nada.
  @ApiPropertyOptional({ example: 'Matemáticas' })
  @ValidateIf((user) => user.role === 'TEACHER')  // ← condición
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  specialty?: string;

  // ------------------------------------------------------------
  // hireDate?: "2026-12-07"
  // ------------------------------------------------------------
  // Fecha de contratación (solo para TEACHER).
  //
  // @ValidateIf: misma lógica que specialty.
  //   Solo se valida si role === 'TEACHER'.
  //
  // @IsDateString({ strict: true })
  //   → Debe ser una fecha en formato ISO 8601: "YYYY-MM-DD".
  //   `strict: true` → NO acepta formatos como "12/07/2026"
  //   o "07-Dec-2026". Solo "2026-12-07".
  //
  //   Sin `strict`, aceptaría "2026-12-07T00:00:00.000Z"
  //   (fecha completa con hora). Con `strict`, solo la fecha.
  //
  // ⚠️ Nota: aunque tiene @ValidateIf, NO tiene @IsOptional().
  //   Esto significa que para TEACHER es OBLIGATORIO:
  //   si role = 'TEACHER' y hireDate no viene → 400.
  //   Para ADMIN/RECEPTIONIST → se salta (no importa si viene o no).
  @ApiPropertyOptional({ example: '2026-12-07' })
  @ValidateIf((user) => user.role === 'TEACHER')
  @IsDateString({ strict: true })
  hireDate?: string;
}   
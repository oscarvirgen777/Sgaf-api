// Transform: decorador de class-transformer que modifica el valor ANTES de que
// los validadores lo reciban. En este DTO se usa para:
// - trim(): eliminar espacios sobrantes (nombres, teléfonos, emails)
// - toLowerCase(): normalizar emails a minúsculas (para consistencia en la BD)
import { Transform } from 'class-transformer';
// ApiProperty: documenta un campo REQUERIDO en Swagger.
// ApiPropertyOptional: documenta un campo OPCIONAL en Swagger.
//
// Ambos generan una "fila" en la documentación interactiva con el nombre,
// tipo, ejemplo y descripción del campo.
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
// Validadores de class-validator:
// - IsByteLength: verifica la longitud en BYTES (no caracteres). Es crítico
//                 para bcrypt: su algoritmo de hashing tiene un límite duro
//                 de 72 BYTES de entrada. Si el password excede 72 bytes,
//                 bcrypt lo trunca silenciosamente (sin error), lo que causa
//                 que dos passwords diferentes que comparten los primeros 72
//                 bytes se hasheen igual.
// - IsEmail:    verifica que el string tenga formato de email válido
// - IsNotEmpty: verifica que el string no esté vacío ("" o "   " fallan)
// - IsOptional: permite que el campo no esté presente en el body sin marcar error
// - IsString:   verifica que el valor sea de tipo texto
// - MaxLength:  limita la cantidad máxima de caracteres
import {
  IsByteLength,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

// DTO para el registro de un nuevo estudiante (self-service).
//
// ¿Cuándo se usa?
// Cuando un estudiante (o su tutor) se registra por primera vez en el sistema
// a través del frontend. El endpoint sería algo como:
//   POST /students/register
//
// ¿Qué hace el servicio con estos datos?
// 1. Verifica que el email no esté registrado (unique constraint)
// 2. Crea un User con:
//    - role: 'STUDENT'
//    - status: 'PENDING_APPROVAL' (requiere aprobación de un admin)
//    - passwordHash: bcrypt.hash(password, 12)
// 3. Crea un Tutor con los datos del tutor
// 4. Crea un Student (perfil académico) vinculado al User y al Tutor
//    - enrollmentCode: generado automáticamente (ej. "SGAF-2026-0001")
// 5. (Opcional) Genera la obligación de inscripción si hay grupos disponibles
//
// ¿Por qué el registro crea un Tutor?
// En el schema, Student requiere un tutorId (no es nullable). El tutor
// es la persona responsable legalmente del estudiante (padre, madre,
// tutor legal). Se crea en el mismo flujo porque:
// - El estudiante no puede existir sin tutor (constraint de BD)
// - El tutor es información necesaria desde el inicio (contacto de emergencia,
//   notificaciones de deudas, etc.)
//
// Nota: el tutor NO tiene su propia cuenta de usuario. Es un "contacto"
// asociado al estudiante, no un usuario del sistema.
export class RegisterStudentDto {
  // === DATOS DEL ESTUDIANTE ===

  // Correo electrónico del estudiante.
  //
  // El Transform hace dos cosas:
  // 1. trim() → elimina espacios sobrantes ("  user@x.com " → "user@x.com")
  // 2. toLowerCase() → normaliza a minúsculas ("User@X.COM" → "user@x.com")
  //
  // ¿Por qué toLowerCase?
  // En la BD el email se guarda en minúsculas (es @unique). Si se guardara
  // "Ana@Correo.com" y luego "ana@correo.com", serían dos registros diferentes
  // (PostgreSQL por defecto distingue mayúsculas). Al normalizar a minúsculas
  // en el DTO, se garantiza que la búsqueda y la unicidad sean consistentes.
  //
  // MaxLength(254): límite RFC 5321 para emails.
  @ApiProperty({
    example: 'alumno@correo.com',
    description: 'Correo electrónico del estudiante.',
  })
  // Trim + lowercase antes de validar
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()       // Formato válido: algo@algo.algo
  @MaxLength(254)  // Límite estándar RFC
  email: string;

  // Contraseña del estudiante.
  //
  // IsByteLength(8, 72): mínimo 8 y máximo 72 BYTES.
  //
  // ¿Por qué 72 y no 72 caracteres?
  // bcrypt tiene un límite HARD de 72 BYTES de entrada. Si el password
  // excede 72 bytes, bcrypt lo trunca silenciosamente (no lanza error).
  // Esto causa un bug de seguridad: dos passwords que comparten los
  // primeros 72 bytes se hasheen igual.
  //
  // Ejemplo del problema:
  //   "MiPass123" + "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" (50 A's)
  //   "MiPass123" + "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB" (50 B's)
  //   Ambos tienen >72 bytes, pero bcrypt solo hashea los primeros 72.
  //   Si los primeros 72 bytes son iguales → mismo hash → login con cualquiera.
  //
  // ¿Por qué IsByteLength y no MinLength/MaxLength?
  // Porque MinLength/MaxLength cuentan CARACTERES, no BYTES. Un carácter
  // Unicode (ej. "ñ", "é", emoji) puede ocupar 2-4 bytes en UTF-8.
  // Un password de 72 caracteres ASCII = 72 bytes (OK), pero un password
  // de 72 caracteres con acentos podría ser >72 bytes (truncado por bcrypt).
  // IsByteLength cuenta los bytes reales de la representación UTF-8.
  //
  // Mínimo 8: política de seguridad básica. Menos de 8 caracteres es
  // demasiado débil para un hash de 12 rounds.
  @ApiProperty({
    example: 'Estudiante123',
    description: 'Contraseña de entre 8 y 72 bytes para compatibilidad con bcrypt.',
  })
  @IsString()
  // 8-72 BYTES (no caracteres): compatibilidad con el límite de bcrypt
  @IsByteLength(8, 72)
  password: string;

  // Nombre(s) del estudiante.
  //
  // MaxLength(80): suficiente para nombres completos con doble nombre
  // ("María de la Soledad Guadalupe") sin ser excesivo.
  //
  // El Trim elimina espacios sobrantes que el usuario podría escribir
  // por error ("  Ana  " → "Ana").
  @ApiProperty({ example: 'Ana' })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  firstName: string;

  // Apellido(s) del estudiante.
  //
  // En México es común tener doble apellido ("Garcia Lopez"), por eso
  // MaxLength(80) en vez de 40.
  @ApiProperty({ example: 'Garcia' })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  lastName: string;

  // Teléfono del estudiante (opcional).
  //
  // Es opcional porque:
  // - No todos los estudiantes tienen teléfono propio
  // - El teléfono del tutor es el contacto principal (tutorPhone es requerido)
  // - Se puede agregar después desde el perfil
  //
  // MaxLength(20): suficiente para cualquier formato de teléfono
  // internacional (+52 644 123 4567 = 15 caracteres con espacios).
  @ApiPropertyOptional({ example: '6441234567' })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(20)
  phone?: string;  // Opcional en TypeScript

  // === DATOS DEL TUTOR (guardián) ===
  //
  // El tutor es la persona responsable legalmente del estudiante.
  // En el schema, Student requiere un tutorId (no nullable), por lo que
  // estos datos son OBLIGATORIOS en el registro.
  //
  // El tutor NO es un "usuario" del sistema: no tiene login, no puede
  // acceder al panel. Es un contacto asociado al estudiante para:
  // - Notificaciones de deudas y suspensiones
  // - Contacto de emergencia
  // - Verificación de identidad del estudiante

  // Nombre(s) del tutor.
  //
  // Mismas reglas que firstName del estudiante: trim, no vacío, máx 80.
  @ApiProperty({ example: 'Roberto' })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  tutorFirstName: string;

  // Apellido(s) del tutor.
  @ApiProperty({ example: 'Garcia Lopez' })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  tutorLastName: string;

  // Correo del tutor (opcional).
  //
  // Es opcional porque:
  // - No todos los tutores tienen email
  // - El teléfono del tutor (tutorPhone) es el canal de contacto principal
  // - Se puede agregar después si el tutor lo solicita
  //
  // El Transform aplica trim + toLowerCase (mismo patrón que el email
  // del estudiante) para consistencia en la BD.
  //
  // Nota: el email del tutor NO es @unique en el schema (Tutor.email
  // no tiene constraint de unicidad). Un mismo tutor puede tener
  // varios estudiantes, y su email se repite en cada registro.
  @ApiPropertyOptional({ example: 'tutor@correo.com' })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  tutorEmail?: string;  // Opcional

  // Teléfono del tutor (REQUERIDO).
  //
  // A diferencia del email del tutor (opcional), el teléfono SÍ es
  // obligatorio porque:
  // - Es el canal principal de contacto para notificaciones urgentes
  //   (suspensión por deudas, aprobación de cuenta, etc.)
  // - El schema Prisma define Tutor.phone como String (no nullable)
  // - Sin teléfono, la institución no podría contactar al responsable
  //   legal del estudiante en caso de emergencia
  //
  // MaxLength(20): mismo que phone del estudiante.
  @ApiProperty({ example: '6449876543' })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  tutorPhone: string;
}   
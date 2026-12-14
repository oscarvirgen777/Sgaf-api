// ============================================================
// ARCHIVO: login.dto.ts
// ============================================================
// DTO para el endpoint de INICIO DE SESIÓN (login).
//
// ¿Dónde se usa?
//   POST /auth/login
//   Body: { "email": "admin@sgaf.com", "password": "Admin12345" }
//
// Es el DTO MÁS SIMPLE del proyecto: solo 2 campos.
// No tiene @Transform complejo, no tiene @ValidateIf,
// no tiene campos opcionales. Es la "puerta de entrada"
// de cualquier usuario a la API.
//
// Flujo:
//   1. El cliente (frontend) envía email + password.
//   2. ValidationPipe valida contra este DTO.
//   3. AuthService compara el password con el hash en BD (bcrypt).
//   4. Si coincide → genera un JWT y lo devuelve.
//   5. Si no → 401 Unauthorized.

// ============================================================
// IMPORTS
// ============================================================

// @nestjs/swagger: documentación en Swagger UI.
import { ApiProperty } from '@nestjs/swagger';

// class-transformer:
//   @Transform → normaliza el valor ANTES de validar.
//   Aquí: quita espacios y convierte a minúsculas.
import { Transform } from 'class-transformer';

// class-validator: validadores.
import {
  IsEmail,     // Debe ser un email válido (contiene @ y dominio)
  IsNotEmpty,  // No puede ser "" (vacío)
  IsString,    // Debe ser un string
  MaxLength,   // Longitud máxima
  MinLength,   // Longitud mínima
} from 'class-validator';

// ============================================================
// DTO: LoginDto
// ============================================================
// ⚠️ DIFERENCIA CLAVE con CreateUserDto:
//
//   CreateUserDto:
//     @MaxLength(72)  → porque bcrypt truncaría a 72 bytes.
//
//   LoginDto:
//     @MinLength(8)   → mínimo 8 (mismo requisito de creación).
//     SIN @MaxLength  → ¿por qué?
//
//   Porque en LOGIN no vas a hashear la contraseña:
//   solo la vas a COMPARAR con el hash guardado.
//   bcrypt.compare(password, hash) funciona con cualquier
//   longitud de entrada (internamente la hashea y compara).
//
//   Sin embargo, NO poner @MaxLength aquí es un pequeño
//   riesgo: un atacante podría enviar una contraseña de
//   10,000 caracteres para hacer bcrypt trabajar más
//   (ataque de "resource exhaustion"). En la práctica,
//   el @MinLength(8) + el hecho de que bcrypt es O(1)
//   en tiempo (siempre 12 rounds) mitiga esto.
//
//   Si quisieras ser más estricto, podrías agregar
//   @MaxLength(72) aquí también (consistencia con CreateUserDto).
export class LoginDto {

  // ------------------------------------------------------------
  // email: "admin@sgaf.com"
  // ------------------------------------------------------------
  // Correo electrónico del usuario que intenta iniciar sesión.
  //
  // @Transform: normaliza a minúsculas y quita espacios.
  //   "  Admin@SGAF.COM  " → "admin@sgaf.com"
  //
  // ¿Por qué es CRÍTICO aquí?
  //   Porque en la BD, el email se guardó normalizado
  //   (en CreateUserDto y RegisterStudentDto también se
  //   normaliza). Si aquí NO normalizaras, un usuario que
  //   escribiera "Admin@SGAF.COM" no encontraría su cuenta
  //   (la BD tiene "admin@sgaf.com").
  //
  //   Es decir: el @Transform de login DEBE ser el mismo
  //   que el de registro/creación. Si no coinciden →
  //   "contraseña incorrecta" (aunque la contraseña sea correcta).
  //
  // @IsEmail(): valida formato (debe tener @ y dominio válido).
  // @MaxLength(254): estándar RFC 5321 para emails.
  @ApiProperty({
    description: 'Correo electrónico del usuario.',
    example: 'admin@sgaf.com',
    maxLength: 254,
  })
  @Transform(({ value }) =>
    typeof value === 'string'
      ? value.trim().toLowerCase()  // ← MISMA normalización que en el registro
      : value,
  )
  @IsEmail()
  @MaxLength(254)
  email: string;

  // ------------------------------------------------------------
  // password: "Admin12345"
  // ------------------------------------------------------------
  // Contraseña del usuario.
  //
  // ⚠️ SEGURIDAD: este valor NUNCA se loguea, NUNCA se guarda,
  //    NUNCA se devuelve en una respuesta. Solo se usa para
  //    compararla con el hash en la BD (bcrypt.compare).
  //
  // @IsString(): debe ser texto (no un número, no un objeto).
  // @IsNotEmpty(): no puede ser "" (evita peticiones vacías).
  // @MinLength(8): mínimo 8 caracteres.
  //
  // ¿Por qué @MinLength(8) aquí y no en el service?
  //   Porque es una regla de FORMATO de entrada, no de negocio.
  //   Si el password tiene 3 caracteres, no tiene sentido
  //   buscar en la BD: ya sabes que no va a coincidir con
  //   ningún hash (todos se crearon con mínimo 8).
  //   Rechazar en el DTO ahorra una query a la BD.
  //
  // ⚠️ NO se agrega @Transform aquí:
  //   La contraseña NO se normaliza (no se hace trim, no se
  //   cambia a minúsculas). " Password123 " ≠ "Password123".
  //   Los espacios son parte de la contraseña.
  //   Si el usuario la escribió con espacios, es su problema
  //   (y el frontend debería evitarlo con input type="password").
  @ApiProperty({
    description: 'Contraseña del usuario. Debe tener al menos 8 caracteres.',
    example: 'Admin12345',
    minLength: 8,
  })
  @IsString()
  @IsNotEmpty()
  @MinLength(8)
  password: string;
}   
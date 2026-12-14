// ============================================================
// IMPORTS
// ============================================================

// class-transformer:
//   @Transform → "pre-procesador" que modifica el valor ANTES de validar.
//   Aquí se usa para quitar espacios sobrantes (trim).
import { Transform } from 'class-transformer';

// @nestjs/swagger: documentación automática en Swagger UI.
import { ApiProperty } from '@nestjs/swagger';

// class-validator: validadores que se ejecutan DESPUÉS del @Transform.
// Si alguno falla → 400 Bad Request.
import {
  IsString,     // Debe ser un string
  MaxLength,    // Longitud máxima
  MinLength,    // Longitud mínima
  IsNotEmpty,   // No puede ser "" (vacío)
} from 'class-validator';

// ============================================================
// DTO: SuspendUserDto
// ============================================================
// DTO para SUSPENDER un usuario (acción administrativa).
//
// Contexto de uso:
//   Un ADMIN (o RECEPTIONIST, según el endpoint) suspende a un
//   usuario (estudiante o personal) y debe justificar el motivo.
//
// Este DTO es MÍNIMO: solo un campo (`reason`).
// El ID del usuario a suspender viene por la URL
// (ej: POST /users/:id/suspend), no por el body.
//
// ¿Por qué exigir un mínimo de 5 caracteres?
//   Para evitar suspensiones sin justificación real.
//   Un "x" o "hola" no es un motivo válido.
//   El mínimo de 5 obliga a escribir algo descriptivo.
export class SuspendUserDto {

  // ------------------------------------------------------------
  // reason: "Incumplimiento del reglamento escolar."
  // ------------------------------------------------------------
  // Motivo de la suspensión. Es el ÚNICO campo del body.
  //
  // @Transform: quita espacios sobrantes.
  //   "  Incumplimiento del reglamento.  " → "Incumplimiento del reglamento."
  //   Evita guardar espacios innecesarios en la BD.
  //
  // @IsString(): debe ser texto (no un número, no un objeto).
  // @IsNotEmpty(): no puede ser "" (cadena vacía).
  //   ⚠️ Nota: @IsNotEmpty() y @MinLength(5) se solapan,
  //   pero no es redundancia inútil: @IsNotEmpty() rechaza
  //   explícitamente "" y null, mientras que @MinLength(5)
  //   rechaza strings de 0 a 4 caracteres. Juntos cubren
  //   todos los casos de "texto insuficiente".
  //
  // @MinLength(5): mínimo 5 caracteres.
  //   "abc" → 400 | "hola" → 400 | "hola!" → ✓
  //
  // @MaxLength(500): máximo 500 caracteres.
  //   Evita que alguien pegue un ensayo de 10,000 chars.
  //   500 es suficiente para un motivo descriptivo
  //   ("Incumplimiento del reglamento escolar, artículo 12,
  //    falta de asistencia reiterada en 3 semanas").
  //
  // En Swagger, `minLength` y `maxLength` son solo informativos
  // (documentan el rango para quien lee la API); la validación
  // real la hacen @MinLength y @MaxLength.
  @ApiProperty({
    example: 'Incumplimiento del reglamento escolar.',
    description: 'Motivo de la suspensión administrativa.',
    minLength: 5,
    maxLength: 500,
  })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MinLength(5)
  @MaxLength(500)
  reason: string;
}   
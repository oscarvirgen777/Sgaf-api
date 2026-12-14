// ============================================================
// IMPORTS
// ============================================================

// class-transformer:
//   @Transform → "pre-procesador" que modifica el valor ANTES de
//   validar. Se ejecuta primero, luego los validadores de class-validator.
//   Útil para normalizar datos (trim, toUpperCase, etc.) sin
//   tener que hacerlo manualmente en el service.
import { Transform } from 'class-transformer';

// @nestjs/swagger:
//   @ApiProperty / @ApiPropertyOptional → generan la documentación
//   en Swagger UI. No afectan el comportamiento, solo la doc.
//   - ApiProperty        → campo OBLIGATORIO (aparece marcado en rojo)
//   - ApiPropertyOptional → campo OPCIONAL (aparece con "(optional)")
import {
  ApiProperty,
  ApiPropertyOptional,
} from '@nestjs/swagger';

// class-validator:
//   Estos decoradores VALIDAN el valor después del @Transform.
//   Si alguno falla, NestJS devuelve 400 Bad Request automáticamente
//   (gracias a ValidationPipe, que se activa en main.ts).
import {
  IsInt,              // Debe ser un número entero (sin decimales)
  IsNotEmpty,         // No puede ser "", null, undefined ni 0
  IsNumber,           // Debe ser un número (entero o decimal)
  IsOptional,         // Si es null/undefined, se SALTAN los otros validadores
  IsString,           // Debe ser un string
  Max,                // Valor máximo numérico
  MaxLength,          // Longitud máxima de string
  Min,                // Valor mínimo numérico
} from 'class-validator';

// ============================================================
// DTO: CreateSubjectDto
// ============================================================
// Un DTO (Data Transfer Object) define:
//   1. QUÉ campos acepta el endpoint (estructura).
//   2. CÓMO se validan (reglas con class-validator).
//   3. CÓMO se documentan (con @nestjs/swagger).
//
// Cuando el controller hace:
//   create(@Body() dto: CreateSubjectDto)
// NestJS:
//   a. Convierte el JSON del body a una instancia de esta clase.
//   b. Aplica los @Transform (normalizan el valor).
//   c. Ejecuta los validadores de class-validator.
//   d. Si algo falla → 400 con los detalles del error.
//   e. Si todo pasa → el service recibe un objeto limpio y validado.
//
// ⚠️ El ORDEN de los decoradores NO importa funcionalmente,
//    pero por convención se escribe:
//    1. @ApiProperty (documentación)
//    2. @Transform (transformación)
//    3. Validadores de class-validator
export class CreateSubjectDto {

  // ------------------------------------------------------------
  // code: "MAT-101"
  // ------------------------------------------------------------
  // Código único de la materia (ej: "MAT-101", "FIS-202").
  //
  // @Transform: si viene en minúsculas o con espacios,
  //   lo normaliza automáticamente.
  //   " mat-101 " → "MAT-101"
  //
  // Validación:
  //   @IsString()    → debe ser texto
  //   @IsNotEmpty()  → no puede ser "" (vacío)
  //   @MaxLength(20) → máximo 20 caracteres
  @ApiProperty({
    example: 'MAT-101',
    description: 'Código único de la materia.',
  })
  @Transform(({ value }) =>
    typeof value === 'string'
      ? value.trim().toUpperCase()  // " mat-101 " → "MAT-101"
      : value,                      // si no es string, no tocar
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  code: string;

  // ------------------------------------------------------------
  // name: "Matemáticas I"
  // ------------------------------------------------------------
  // Nombre visible de la materia.
  //
  // @Transform: solo hace .trim() (quita espacios sobrantes).
  //   "  Matemáticas I  " → "Matemáticas I"
  //
  // Validación:
  //   @IsString()    → debe ser texto
  //   @IsNotEmpty()  → no puede ser vacío
  //   @MaxLength(100) → máximo 100 caracteres
  @ApiProperty({ example: 'Matemáticas I' })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  // ------------------------------------------------------------
  // description?: "Fundamentos de álgebra..."
  // ------------------------------------------------------------
  // Descripción opcional de la materia.
  //
  // ⚠️ @IsOptional() es CLAVE aquí:
  //   Si el cliente NO envía este campo (o envía null/undefined),
  //   los demás validadores (@IsString, @MaxLength) se SALTAN.
  //   Sin @IsOptional(), un campo ausente fallaría en @IsString().
  //
  // El `?` en TypeScript indica que la propiedad es opcional.
  @ApiPropertyOptional({
    example: 'Fundamentos de álgebra y aritmética.',
  })
  @IsOptional()  // ← si es null/undefined, no validar el resto
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(500)
  description?: string;  // ← el `?` marca como opcional en TypeScript

  // ------------------------------------------------------------
  // credits: 5
  // ------------------------------------------------------------
  // Número de créditos de la materia.
  //
  // @IsInt() → debe ser ENTERO (5 ✓, 5.5 ✗, "5" ✗)
  // @Min(1)  → mínimo 1 crédito
  // @Max(100) → máximo 100 créditos
  //
  // Nota: no necesita @Transform porque los números no se
  // "normalizan" como los strings.
  @ApiProperty({ example: 5, minimum: 1, maximum: 100 })
  @IsInt()
  @Min(1)
  @Max(100)
  credits: number;

  // ------------------------------------------------------------
  // enrollmentCost: 1500
  // ------------------------------------------------------------
  // Costo de inscripción en pesos mexicanos (MXN).
  //
  // @IsNumber({ maxDecimalPlaces: 2 }) → permite decimales,
  //   pero máximo 2 (1500.50 ✓, 1500.555 ✗, "1500" ✗).
  // @Min(0) → no puede ser negativo.
  // @Max(99999999.99) → límite superior (evita overflow).
  //
  // Por qué no @IsInt()? Porque un costo puede tener centavos
  // (ej: 1500.50).
  @ApiProperty({
    example: 1500,
    minimum: 0,
    maximum: 99999999.99,
    description: 'Costo de inscripción en MXN.',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999999.99)
  enrollmentCost: number;

  // ------------------------------------------------------------
  // monthlyCost: 1200
  // ------------------------------------------------------------
  // Costo mensual (cuota) en MXN.
  // Misma lógica que enrollmentCost.
  @ApiProperty({
    example: 1200,
    minimum: 0,
    maximum: 99999999.99,
    description: 'Costo mensual en MXN.',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999999.99)
  monthlyCost: number;
}   
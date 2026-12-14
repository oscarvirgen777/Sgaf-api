// Transform: decorador de class-transformer para transformar valores antes de la validación
import { Transform } from 'class-transformer';
// ApiProperty: decorador de Swagger para documentar la propiedad en la API
import { ApiProperty } from '@nestjs/swagger';
// Validadores de class-validator para las reglas de cada campo
import {
  IsDateString,   // Verifica que el string sea una fecha válida
  IsInt,          // Verifica que sea un número entero
  IsNotEmpty,     // Verifica que no esté vacío
  IsString,       // Verifica que sea un string
  Max,            // Límite superior numérico
  MaxLength,      // Longitud máxima de string
  Min,            // Límite inferior numérico
} from 'class-validator';

// DTO para crear un nuevo período académico
export class CreateAcademicPeriodDto {
  // Nombre del período (ej. "Enero - Junio 2027")
  @ApiProperty({
    example: 'Enero - Junio 2027',
    description: 'Nombre del período académico.',
    maxLength: 100,
  })
  // Trim automático: elimina espacios sobrantes del inicio y fin antes de validar
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  // Fecha de inicio del período (formato ISO: YYYY-MM-DD)
  @ApiProperty({
    example: '2027-01-15',
    description: 'Fecha de inicio del período.',
  })
  // strict: true exige formato ISO 8601 estricto (sin horas, sin offsets)
  @IsDateString({ strict: true })
  startDate: string;

  // Fecha de finalización del período
  @ApiProperty({
    example: '2027-06-30',
    description: 'Fecha de finalización del período.',
  })
  @IsDateString({ strict: true })
  endDate: string;

  // Máximo de créditos que un estudiante puede inscribir en este período
  @ApiProperty({
    example: 30,
    description: 'Máximo de créditos permitidos.',
    minimum: 1,
    maximum: 1000,
  })
  @IsInt()
  @Min(1)
  @Max(1000)
  maxCredits: number;
}   
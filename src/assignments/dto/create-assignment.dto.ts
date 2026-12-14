// Decorador de Swagger para documentar propiedades en la API
import { ApiProperty } from '@nestjs/swagger';
// Validadores de class-validator
import {
  IsDateString,  // Verifica que el string sea una fecha válida en formato ISO 8601
  IsNotEmpty,    // Verifica que no esté vacío
  IsString,      // Verifica que sea un string
  MaxLength,     // Longitud máxima del string
} from 'class-validator';

// DTO para crear una nueva actividad/tarea asignada a un grupo
export class CreateAssignmentDto {
  // Título de la actividad (ej. "Tarea 1 - Álgebra")
  @ApiProperty({
    example: 'Tarea 1 - Álgebra',
    maxLength: 120,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  title: string;

  // Instrucciones detalladas para el estudiante (cuerpo de la tarea)
  @ApiProperty({
    example: 'Resolver los ejercicios de las páginas 20 a 25.',
    maxLength: 5000,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  instructions: string;

  // Fecha límite de entrega (formato ISO 8601 completo con hora)
  @ApiProperty({
    example: '2027-02-15T23:59:00.000Z',
    description: 'Fecha límite en formato ISO 8601.',
  })
  // strict: true exige formato ISO 8601 estricto (con hora y milisegundos)
  @IsDateString({ strict: true })
  dueDate: string;
}   
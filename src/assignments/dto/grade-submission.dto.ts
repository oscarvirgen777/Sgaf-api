// Decorador de Swagger para documentar propiedades en la API
import { ApiProperty } from '@nestjs/swagger';
// Validadores de class-validator para números
import {
  IsNumber,  // Verifica que sea un número (con opción de limitar decimales)
  Max,       // Límite superior
  Min,       // Límite inferior
} from 'class-validator';

// DTO para calificar una entrega (submission) de un estudiante
export class GradeSubmissionDto {
  // Calificación numérica del 0 al 100 (permite hasta 2 decimales, ej. 95.50)
  @ApiProperty({
    example: 95,
    minimum: 0,
    maximum: 100,
    description: 'Calificación numérica de 0 a 100.',
  })
  // maxDecimalPlaces: 2 permite valores como 87.50 pero rechaza 87.555
  @IsNumber({
    maxDecimalPlaces: 2,
  })
  @Min(0)
  @Max(100)
  grade: number;
}   
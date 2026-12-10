
import { ApiProperty } from '@nestjs/swagger';
import {
  IsNumber,
  Max,
  Min,
} from 'class-validator';

export class GradeSubmissionDto {
  @ApiProperty({
    example: 95,
    minimum: 0,
    maximum: 100,
    description: 'Calificación numérica de 0 a 100.',
  })
  @IsNumber({
    maxDecimalPlaces: 2,
  })
  @Min(0)
  @Max(100)
  grade: number;
}

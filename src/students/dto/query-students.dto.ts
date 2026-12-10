
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class QueryStudentsDto {
  @ApiPropertyOptional({
    description:
      'Buscar estudiantes por nombre, apellido, correo o código de inscripción.',
    example: 'Ana',
  })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({
    description: 'Filtrar por estado de la cuenta.',
    enum: [
      'PENDING_APPROVAL',
      'ACTIVE',
      'SUSPENDED_FOR_DEBT',
      'SUSPENDED_ADMINISTRATIVE',
      'INACTIVE',
    ],
  })
  @IsOptional()
  @IsIn([
    'PENDING_APPROVAL',
    'ACTIVE',
    'SUSPENDED_FOR_DEBT',
    'SUSPENDED_ADMINISTRATIVE',
    'INACTIVE',
  ])
  status?: string;

  @ApiPropertyOptional({
    example: 1,
    default: 1,
    minimum: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({
    example: 10,
    default: 10,
    minimum: 1,
    maximum: 50,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit = 10;
}

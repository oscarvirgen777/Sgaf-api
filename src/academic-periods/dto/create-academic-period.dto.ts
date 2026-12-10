
import { Transform } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import {
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateAcademicPeriodDto {
  @ApiProperty({
    example: 'Enero - Junio 2027',
    description: 'Nombre del período académico.',
    maxLength: 100,
  })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @ApiProperty({
    example: '2027-01-15',
    description: 'Fecha de inicio del período.',
  })
  @IsDateString({ strict: true })
  startDate: string;

  @ApiProperty({
    example: '2027-06-30',
    description: 'Fecha de finalización del período.',
  })
  @IsDateString({ strict: true })
  endDate: string;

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

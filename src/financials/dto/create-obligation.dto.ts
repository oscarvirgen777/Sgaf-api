
import { ApiProperty } from '@nestjs/swagger';
import {
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateObligationDto {
  @ApiProperty({
    example: 'cmxdz568o00035gya8ucexeu0',
    description: 'ID del estudiante que tendrá la obligación.',
  })
  @IsString()
  @IsNotEmpty()
  studentId: string;

  @ApiProperty({
    example: 'Material didáctico',
    description: 'Descripción del concepto que se cobrará.',
    minLength: 3,
    maxLength: 150,
  })
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(150)
  description: string;

  @ApiProperty({
    example: 850,
    description: 'Importe de la obligación en MXN.',
    minimum: 0.01,
    maximum: 99999999.99,
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(99999999.99)
  amount: number;

  @ApiProperty({
    example: '2026-12-20',
    description: 'Fecha límite de pago en formato YYYY-MM-DD.',
  })
  @IsDateString({ strict: true })
  dueDate: string;
}

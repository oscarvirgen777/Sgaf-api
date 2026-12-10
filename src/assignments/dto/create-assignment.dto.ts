
import { ApiProperty } from '@nestjs/swagger';
import {
  IsDateString,
  IsNotEmpty,
  IsString,
  MaxLength,
} from 'class-validator';

export class CreateAssignmentDto {
  @ApiProperty({
    example: 'Tarea 1 - Álgebra',
    maxLength: 120,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  title: string;

  @ApiProperty({
    example: 'Resolver los ejercicios de las páginas 20 a 25.',
    maxLength: 5000,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  instructions: string;

  @ApiProperty({
    example: '2027-02-15T23:59:00.000Z',
    description: 'Fecha límite en formato ISO 8601.',
  })
  @IsDateString({ strict: true })
  dueDate: string;
}

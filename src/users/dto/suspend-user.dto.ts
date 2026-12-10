
import { Transform } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import {
  IsString,
  MaxLength,
  MinLength,
  IsNotEmpty,
} from 'class-validator';

export class SuspendUserDto {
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

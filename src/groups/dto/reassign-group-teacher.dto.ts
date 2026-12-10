
import { Transform } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsString,
  MaxLength,
} from 'class-validator';

export class ReassignGroupTeacherDto {
  @ApiProperty({
    example: 'cmxgj8osx0005msyavcnfnq27',
    description: 'ID del perfil del nuevo docente.',
  })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  teacherId: string;
}


import { Transform } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import {
  IsEmail,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export class SimulateOnlinePaymentDto {
  @ApiProperty({
    example: 'alumno@sgaf.com',
    description: 'Correo electrónico asociado al estudiante.',
  })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email: string;

  @ApiProperty({
    example: 'SGAF-44085905',
    description: 'Código único de inscripción del estudiante.',
  })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(13)
  @Matches(/^SGAF-[A-F0-9]{8}$/, {
    message: 'El código de inscripción tiene un formato inválido.',
  })
  enrollmentCode: string;
}


import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class CreateUserDto {
  @ApiProperty({ example: 'recepcion@sgaf.com' })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email: string;

  @ApiProperty({ example: 'Password123', minLength: 8 })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  password: string;

  @ApiProperty({ example: 'María' })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  firstName: string;

  @ApiProperty({ example: 'López' })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  lastName: string;

  @ApiPropertyOptional({ example: '6441234567' })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  phone?: string;

  @ApiProperty({
    enum: ['ADMIN', 'RECEPTIONIST', 'TEACHER'],
    example: 'RECEPTIONIST',
  })
  @IsIn(['ADMIN', 'RECEPTIONIST', 'TEACHER'])
  role: 'ADMIN' | 'RECEPTIONIST' | 'TEACHER';

  @ApiPropertyOptional({ example: 'Matemáticas' })
  @ValidateIf((user) => user.role === 'TEACHER')
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  specialty?: string;

  @ApiPropertyOptional({ example: '2026-12-07' })
  @ValidateIf((user) => user.role === 'TEACHER')
  @IsDateString({ strict: true })
  hireDate?: string;
}

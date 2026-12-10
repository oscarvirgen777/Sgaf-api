
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
} from 'class-validator';

export class SubmitAssignmentDto {
  @ApiPropertyOptional({
    example: 'La solución del ejercicio es...',
    description: 'Contenido escrito de la entrega.',
    maxLength: 10000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  content?: string;

  @ApiPropertyOptional({
    example: 'https://storage.example.com/tareas/archivo.pdf',
    description: 'URL HTTP o HTTPS del archivo almacenado.',
    maxLength: 2048,
  })
  @IsOptional()
  @IsString()
  @IsUrl({
    protocols: ['http', 'https'],
    require_protocol: true,
  })
  @MaxLength(2048)
  fileUrl?: string;
}

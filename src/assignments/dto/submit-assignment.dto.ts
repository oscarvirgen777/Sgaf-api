// ApiPropertyOptional: igual que @ApiProperty pero indica que el campo es opcional
// en la documentación de Swagger (se muestra con un asterisco o "optional")
import { ApiPropertyOptional } from '@nestjs/swagger';
// Validadores de class-validator:
// - IsOptional: permite que el campo no esté presente en el body sin marcar error
// - IsString:  verifica que el valor sea de tipo texto (string)
// - IsUrl:     verifica que el string sea una URL válida (con protocolo, dominio, etc.)
// - MaxLength: limita la cantidad máxima de caracteres
import {
  IsOptional,  // Si el campo no viene en la petición, no lanza error de validación
  IsString,    // Asegura que el valor sea texto y no un número, objeto, etc.
  IsUrl,       // Valida que el string tenga formato de URL correcta
  MaxLength,   // Rechaza strings que superen la longitud indicada
} from 'class-validator';

// DTO para que un estudiante envíe su entrega (submission) de una actividad.
// Ambos campos son opcionales: el estudiante puede enviar solo texto,
// solo archivo, ambos, o ninguno (aunque en la lógica de negocio
// probablemente se exija al menos uno).
export class SubmitAssignmentDto {
  // Contenido escrito de la entrega (texto libre del estudiante)
  // Es opcional: puede que el estudiante solo suba un archivo sin texto
  @ApiPropertyOptional({
    example: 'La solución del ejercicio es...',
    description: 'Contenido escrito de la entrega.',
    maxLength: 10000,
  })
  // IsOptional: si no viene "content" en el JSON, no falla la validación.
  // Sin este decorador, class-validator marcaría el campo como requerido.
  @IsOptional()
  // Si sí viene, debe ser un string (texto plano)
  @IsString()
  // Máximo 10,000 caracteres (~1,500 palabras), suficiente para una respuesta extensa
  @MaxLength(10000)
  content?: string;  // El "?" indica que es opcional en TypeScript (puede ser undefined)

  // URL del archivo subido (PDF, imagen, zip, etc.)
  // El archivo se sube primero a un storage (S3, Cloudinary, etc.) y luego
  // el estudiante envía la URL resultante en este campo
  @ApiPropertyOptional({
    example: 'https://storage.example.com/tareas/archivo.pdf',
    description: 'URL HTTP o HTTPS del archivo almacenado.',
    maxLength: 2048,
  })
  // También es opcional: puede que el estudiante solo escriba texto sin subir archivo
  @IsOptional()
  // Debe ser un string
  @IsString()
  // Valida que sea una URL bien formada:
  // - protocols: solo acepta http:// y https:// (no file://, ftp://, etc.)
  // - require_protocol: true → debe incluir el protocolo explícito
  //   (rechaza "example.com/archivo.pdf" y acepta "https://example.com/archivo.pdf")
  @IsUrl({
    protocols: ['http', 'https'],
    require_protocol: true,
  })
  // 2,048 caracteres es más que suficiente para cualquier URL de storage
  @MaxLength(2048)
  fileUrl?: string;  // Opcional en TypeScript
}   
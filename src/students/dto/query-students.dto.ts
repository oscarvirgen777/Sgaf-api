// ApiPropertyOptional: decorador de Swagger que documenta un campo OPCIONAL.
// A diferencia de @ApiProperty (que marca el campo como requerido), este
// indica en la documentación que el parámetro puede no enviarse.
// Se usa aquí porque TODOS los campos del DTO son opcionales: es un
// DTO de query params (filtros de búsqueda), no un body de creación.
import { ApiPropertyOptional } from '@nestjs/swagger';
// Transform: decorador de class-transformer que modifica el valor ANTES de
// la validación. Se usa aquí para trim del campo "search".
//
// Type: decorador de class-transformer que convierte el tipo del valor
// ANTES de la validación. Los query params SIEMPRE llegan como string
// (ej. "?page=1" → "1" como string, no como número). @Type(() => Number)
// convierte "1" → 1 (número) para que @IsInt() pueda validarlo correctamente.
//
// Sin @Type(() => Number), @IsInt() fallaría porque "1" (string) no es
// un entero. Es un patrón estándar en DTOs de query params numéricos.
import { Transform, Type } from 'class-transformer';
// Validadores de class-validator:
// - IsIn:       verifica que el valor esté en una lista de opciones permitidas
// - IsInt:      verifica que sea un número ENTERO (rechaza 1.5, "1", null)
// - IsOptional: permite que el campo no esté presente en la query sin marcar error
// - IsString:   verifica que el valor sea de tipo texto
// - Max:        límite superior numérico
// - MaxLength:  longitud máxima de un string
// - Min:        límite inferior numérico
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

// DTO para los QUERY PARAMS del endpoint de listado de estudiantes.
//
// ¿Qué es un "Query DTO"?
// Es un DTO que no se usa con @Body() sino con @Query(). Define los
// parámetros que el cliente puede enviar en la URL para filtrar,
// buscar o paginar los resultados:
//
//   GET /students?search=Ana&status=ACTIVE&page=1&limit=10
//
// Todos los campos son OPCIONALES: si el cliente no envía ningún
// parámetro, se devuelve la primera página (10 registros) sin filtros.
//
// ¿Por qué un DTO y no @Query() individual en cada parámetro?
// - Centraliza la validación en un solo lugar
// - Swagger documenta todos los params automáticamente
// - Si se agrega un nuevo filtro, solo se agrega al DTO
// - El controlador queda limpio: @Query() query: QueryStudentsDto
//
// Uso en el controlador:
//   @Get()
//   findAll(@Query() query: QueryStudentsDto) {
//     return this.studentsService.findAll(query);
//   }
export class QueryStudentsDto {
  // Término de búsqueda libre.
  //
  // El servicio lo usará para buscar en múltiples campos con OR:
  //   - Student.user.firstName (CONTAINS, case-insensitive)
  //   - Student.user.lastName  (CONTAINS, case-insensitive)
  //   - Student.user.email     (CONTAINS, case-insensitive)
  //   - Student.enrollmentCode (CONTAINS, case-insensitive)
  //
  // Ejemplo: ?search=Ana → devuelve estudiantes cuyo nombre, apellido,
  // email o código de matrícula contenga "ana" (sin distinguir mayúsculas).
  //
  // El Trim se aplica porque si el usuario escribe "  Ana  " (con espacios
  // por error de tipeo), se limpia a "Ana" antes de buscar. Sin el trim,
  // la búsqueda con LIKE '%  Ana  %' no encontraría resultados.
  //
  // MaxLength(100): limita la búsqueda a 100 caracteres. Más que eso
  // probablemente sea un error de usuario (pegó un párrafo por accidente)
  // y además una búsqueda tan larga es ineficiente en la BD.
  @ApiPropertyOptional({
    description:
      'Buscar estudiantes por nombre, apellido, correo o código de inscripción.',
    example: 'Ana',
  })
  // IsOptional: si no viene "search" en la query, no falla la validación
  @IsOptional()
  // Trim automático: "  Ana  " → "Ana"
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()       // Si sí viene, debe ser texto
  @MaxLength(100)   // Máximo 100 caracteres
  search?: string;  // Opcional en TypeScript (puede ser undefined)

  // Filtro por estado de la cuenta del estudiante.
  //
  // Permite filtrar la lista por un estado específico:
  // - PENDING_APPROVAL:          estudiantes registrados pero aún no aprobados
  // - ACTIVE:                    estudiantes con cuenta activa
  // - SUSPENDED_FOR_DEBT:        suspendidos por deudas vencidas
  // - SUSPENDED_ADMINISTRATIVE:  suspendidos por decisión administrativa
  // - INACTIVE:                  desactivados voluntariamente
  //
  // Es opcional: si no se envía, se devuelven estudiantes de TODOS los estados.
  //
  // IsIn([...]) restringe el valor a los 5 estados válidos. Si el usuario
  // envía ?status=active (minúsculas) o ?status=UNKNOWN, la validación
  // falla con 400 Bad Request.
  //
  // Nota: los valores del array son los MISMOS que el enum UserStatus
  // del schema Prisma. Se repiten aquí (no se importa el enum) porque
  // class-validator no trabaja bien con enums de TypeScript en @IsIn.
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
  status?: string;  // Opcional

  // Número de página (para paginación).
  //
  // ¿Por qué paginar?
  // Una institución puede tener miles de estudiantes. Devolver todos
  // en una sola respuesta sería lento y consumiría mucha memoria.
  // La paginación divide los resultados en "páginas" de tamaño fijo:
  //
  //   ?page=1&limit=10 → registros 1-10
  //   ?page=2&limit=10 → registros 11-20
  //   ?page=3&limit=10 → registros 21-30
  //
  // El servicio lo usa así:
  //   skip:  (page - 1) * limit   → cuántos registros saltar
  //   take:  limit                → cuántos registros devolver
  //
  // @Type(() => Number): los query params siempre llegan como string.
  // "?page=1" → "1" (string). Este decorador lo convierte a 1 (number)
  // ANTES de que @IsInt() lo valide. Sin él, @IsInt() rechazaría "1"
  // porque es un string, no un número.
  //
  // Min(1): la página empieza en 1 (no en 0). Es la convención más
  // común en APIs REST (aunque algunos frameworks usan 0-index).
  //
  // El valor por defecto (page = 1) se define como valor inicial de
  // la propiedad. Si el cliente no envía ?page=..., el DTO tendrá
  // page = 1 por defecto (el ValidationPipe no lo sobreescribe si
  // el campo no viene).
  @ApiPropertyOptional({
    example: 1,
    default: 1,
    minimum: 1,
  })
  @IsOptional()
  @Type(() => Number)  // Convierte "1" (string) → 1 (number)
  @IsInt()             // Debe ser un entero (no 1.5, no "abc")
  @Min(1)             // Mínimo 1 (no existe página 0 ni negativas)
  page = 1;           // Valor por defecto si no se envía el param

  // Tamaño de la página (registros por página).
  //
  // Controla cuántos resultados se devuelven por petición.
  //
  // Min(1): al menos 1 registro por página (no tiene sentido limit=0)
  // Max(50): máximo 50 registros por página. Esto protege la BD de
  //          consultas que devuelvan miles de filas de golpe (que
  //          consumirían memoria y ralentizarían el servidor).
  //          Si el frontend necesita más datos, hace múltiples peticiones
  //          paginadas en vez de una sola gigante.
  //
  // El valor por defecto (limit = 10) es un equilibrio razonable:
  // suficiente para mostrar una tabla sin scroll excesivo, sin ser
  // tan grande como para saturar la respuesta.
  @ApiPropertyOptional({
    example: 10,
    default: 10,
    minimum: 1,
    maximum: 50,
  })
  @IsOptional()
  @Type(() => Number)  // Convierte "10" (string) → 10 (number)
  @IsInt()             // Debe ser un entero
  @Min(1)             // Mínimo 1 registro
  @Max(50)            // Máximo 50 registros por página
  limit = 10;         // Valor por defecto si no se envía el param
}   
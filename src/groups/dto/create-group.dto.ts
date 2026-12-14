// Transform: decorador de class-transformer que modifica el valor ANTES de que
// los validadores lo reciban. Es un "preprocesador" que limpia los datos
// crudos del usuario (espacios sobrantes, etc.) antes de la validación.
//
// Ejemplo: si el frontend envía "  MAT-101-A  " (con espacios),
// el Transform lo convierte a "MAT-101-A" antes de que @IsString() lo valide.
import { Transform } from 'class-transformer';
// ApiProperty: decorador de Swagger que documenta cada campo en la API interactiva.
// Muestra el nombre, tipo, ejemplo y descripción para que los testers y
// frontend developers sepan qué enviar sin leer el código.
import { ApiProperty } from '@nestjs/swagger';
// Validadores de class-validator:
// - IsInt:      verifica que sea un número ENTERO (rechaza 30.5, "30", null)
// - IsNotEmpty: verifica que el string no esté vacío ("" o "   " fallan)
// - IsString:   verifica que el valor sea de tipo texto
// - Max:        límite superior numérico
// - MaxLength:  longitud máxima de un string
// - Min:        límite inferior numérico
import {
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

// DTO para crear un nuevo grupo académico.
//
// Un "grupo" es la instancia concreta de una materia impartida por un profesor
// en un periodo académico. Ejemplo:
//   - Materia: "Matemáticas I" (MAT-101)
//   - Grupo:   "MAT-101-A" → impartido por Carlos en el periodo 2026-2027
//
// Un grupo tiene:
// - Un nombre/identificador (ej. "MAT-101-A")
// - Una capacidad máxima de estudiantes
// - Una materia asociada (subjectId)
// - Un profesor responsable (teacherId)
// - Un periodo académico (academicPeriodId)
//
// Este DTO se usa en endpoints de administración (ADMIN o RECEPTIONIST)
// donde se configuran los grupos disponibles para inscripciones.
export class CreateGroupDto {
  // Nombre o identificador del grupo (ej. "MAT-101-A", "PROG-201-B").
  //
  // El Transform hace trim(): elimina espacios al inicio y fin.
  // Esto es importante porque el nombre se usa como identificador visual
  // en el frontend y en mensajes de error (ej. "Existe un cruce de horario
  // con el grupo MAT-101-A"). Si tuviera espacios sobrantes, se vería mal
  // y podría causar problemas al buscar por nombre.
  //
  // MaxLength(50): suficiente para identificadores como "MATEMATICAS-ADV-GRUPO-EXTREMO-2027"
  // sin permitir nombres absurdamente largos.
  @ApiProperty({
    example: 'MAT-101-A',
    description: 'Nombre o identificador del grupo.',
    maxLength: 50,
  })
  // Trim automático: "  MAT-101-A  " → "MAT-101-A"
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  name: string;

  // Capacidad máxima de estudiantes que puede tener el grupo.
  //
  // IsInt: solo números enteros (no 29.5, no "30", no null).
  // Un grupo no puede tener 29.5 lugares; es un número de sillas/plazas.
  //
  // Min(1): un grupo de 0 plazas no tiene sentido (no se puede inscribir a nadie).
  //
  // Max(500): límite razonable para una institución escolar.
  // Si se necesitara más (ej. una universidad con 5000 alumnos por materia),
  // se crearían múltiples grupos en vez de uno gigante.
  @ApiProperty({
    example: 30,
    minimum: 1,
    maximum: 500,
    description: 'Capacidad máxima de estudiantes.',
  })
  @IsInt()
  @Min(1)
  @Max(500)
  capacity: number;

  // ID de la materia (Subject) a la que pertenece el grupo.
  //
  // Es un FK (foreign key) que referencia a la tabla Subject.id.
  // El servicio que consume este DTO verificará que:
  // 1. El subjectId corresponda a una materia real en la BD
  // 2. Que la materia tenga costos definidos (enrollmentCost, monthlyCost)
  //
  // MaxLength(30): los IDs cuid de Prisma tienen 25 caracteres por defecto,
  // así que 30 es más que suficiente con un pequeño margen.
  //
  // El Trim se aplica igual que en name: si el frontend envía " abc123 ",
  // se limpia a "abc123" antes de buscar en la BD.
  @ApiProperty({ example: 'ID_DE_LA_MATERIA' })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  subjectId: string;

  // ID del docente (Teacher) que impartirá el grupo.
  //
  // Es un FK que referencia a la tabla Teacher.id (NO a User.id).
  // Recordar la relación: User 1:1 Teacher (un usuario puede tener
  // un perfil de docente).
  //
  // El servicio verificará que:
  // 1. El teacherId corresponda a un docente real
  // 2. Que el usuario asociado esté en estado ACTIVE
  //
  // Nota: no se valida aquí que el docente "pueda" impartir la materia
  // (especialidad, carga horaria, etc.) porque eso es lógica de negocio
  // que se aplica en el servicio, no en el DTO.
  @ApiProperty({ example: 'ID_DEL_DOCENTE' })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  teacherId: string;

  // ID del periodo académico (AcademicPeriod) al que pertenece el grupo.
  //
  // Es un FK que referencia a la tabla AcademicPeriod.id.
  // Un grupo siempre vive dentro de un periodo: si el periodo es
  // "2026-2027", el grupo solo acepta inscripciones mientras ese
  // periodo esté vigente.
  //
  // El servicio verificará que:
  // 1. El academicPeriodId corresponda a un periodo real
  // 2. Que no se esté creando un grupo en un periodo que ya finalizó
  @ApiProperty({ example: 'ID_DEL_PERIODO' })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  academicPeriodId: string;
}   
// Transform: decorador de class-transformer que modifica el valor ANTES de que
// los validadores lo reciban. En este caso, elimina espacios sobrantes del inicio
// y fin del ID que envía el frontend.
//
// Ejemplo: si el frontend envía "  cmxgj8osx0005msyavcnfnq27  " (con espacios),
// el Transform lo limpia a "cmxgj8osx0005msyavcnfnq27" antes de la validación.
// Esto es crítico para IDs: un espacio sobrante haría que la búsqueda en la BD
// no encontrara al docente y lanzara un error confuso.
import { Transform } from 'class-transformer';
// ApiProperty: decorador de Swagger que documenta el campo en la API interactiva.
// Muestra el nombre, tipo, ejemplo y descripción para que quien consuma la API
// sepa exactamente qué valor enviar.
import { ApiProperty } from '@nestjs/swagger';
// Validadores de class-validator:
// - IsNotEmpty: verifica que el string no esté vacío ("" o "   " fallan)
// - IsString:   verifica que el valor sea de tipo texto (no un número, null, objeto, etc.)
// - MaxLength:  limita la cantidad máxima de caracteres
import {
  IsNotEmpty,
  IsString,
  MaxLength,
} from 'class-validator';

// DTO para reasignar el docente responsable de un grupo.
//
// ¿Cuándo se usa?
// Cuando un profesor se va de vacaciones, renuncia, o se necesita redistribuir
// la carga académica, un ADMIN o RECEPTIONIST puede cambiar el docente de un
// grupo sin tener que eliminar y recrear el grupo (lo que perdería inscripciones,
// horarios, actividades, etc.).
//
// El endpoint sería algo como:
//   PUT /groups/:groupId/teacher
//   Body: { "teacherId": "cmxgj8osx0005msyavcnfnq27" }
//
// El servicio que consume este DTO verificará que:
// 1. El teacherId corresponda a un perfil de Teacher real en la BD
// 2. Que el usuario asociado al Teacher esté en estado ACTIVE
// 3. Que el nuevo docente no tenga cruces de horario con sus otros grupos
//    (opcional, dependiendo de la política de la institución)
//
// Solo se envía el teacherId porque el ID del grupo ya viene en la URL
// (:groupId). No se necesita enviar el nombre del docente ni su email:
// el servicio lo resuelve desde la BD a partir del ID.
export class ReassignGroupTeacherDto {
  // ID del nuevo docente (referencia a Teacher.id, NO a User.id).
  //
  // Recordar la relación en el schema:
  //   User 1:1 Teacher (un usuario puede tener un perfil de docente)
  //   Teacher 1:N Group (un docente puede impartir varios grupos)
  //
  // El campo teacherId en Group es un FK que apunta a Teacher.id.
  // Al reasignar, se actualiza ese FK al nuevo Teacher.id.
  //
  // MaxLength(30): los IDs cuid de Prisma tienen 25 caracteres por defecto,
  // así que 30 es más que suficiente con un pequeño margen de seguridad.
  //
  // El Trim se aplica igual que en otros DTOs: si el frontend envía
  // " cmxgj8osx0005msyavcnfnq27 " (con espacio al inicio), se limpia
  // antes de buscar en la BD. Sin el trim, la búsqueda fallaría porque
  // " cmxgj..." ≠ "cmxgj..." en PostgreSQL.
  @ApiProperty({
    example: 'cmxgj8osx0005msyavcnfnq27',
    description: 'ID del perfil del nuevo docente.',
  })
  // Trim automático: "  cmxgj8osx...  " → "cmxgj8osx..."
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()       // Debe ser texto (aunque "parezca" un ID, es un string cuid)
  @IsNotEmpty()     // No puede ser "" ni "   "
  @MaxLength(30)    // Máximo 30 caracteres (suficiente para un cuid de 25)
  teacherId: string;
}   
// Transform: decorador de class-transformer que modifica el valor ANTES de que
// los validadores lo reciban. En este caso, elimina espacios sobrantes del ID
// del grupo que envía el frontend.
//
// Ejemplo: si el frontend envía "  cmxabc123  " (con espacios),
// el Transform lo limpia a "cmxabc123" antes de la validación.
// Sin este trim, la búsqueda en la BD fallaría porque " cmxabc123 " ≠ "cmxabc123".
import { Transform } from 'class-transformer';
// ApiProperty: decorador de Swagger que documenta el campo en la API interactiva.
// Muestra el nombre, tipo, ejemplo y descripción para que quien consuma la API
// sepa exactamente qué valor enviar.
import { ApiProperty } from '@nestjs/swagger';
// Validadores de class-validator:
// - IsIn:       verifica que el valor esté en una lista de opciones permitidas
// - IsNotEmpty: verifica que el string no esté vacío ("" o "   " fallan)
// - IsString:   verifica que el valor sea de tipo texto
// - Matches:    verifica que el string coincida con una expresión regular (regex)
// - MaxLength:  limita la cantidad máxima de caracteres
import {
  IsIn,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

// Array de constantes con los días de la semana válidos.
//
// Se define como una constante (no inline en @IsIn) para:
// 1. Reutilizarlo en el @ApiProperty (Swagger muestra las opciones válidas)
// 2. Tener un solo lugar donde cambiar los días si se necesitara
//    (ej. si en el futuro se eliminara SUNDAY por no dar clases los domingos)
// 3. Mantener consistencia con el enum WeekDay del schema Prisma
const WEEK_DAYS = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY',
];

// DTO para crear un horario (Schedule) para un grupo académico.
//
// Un "horario" define CUÁNDO se imparte un grupo:
//   - DÍA: lunes, martes, etc. (WeekDay)
//   - HORA DE INICIO: "08:00"
//   - HORA DE FIN: "09:30"
//
// Un grupo puede tener VARIOS horarios (ej. lunes 08:00-09:30 Y miércoles 10:00-11:30).
// Cada llamada a este endpoint crea UN horario. Si el grupo necesita dos días,
// se llama dos veces con diferentes valores de "day".
//
// ¿Quién lo usa?
// Un ADMIN o RECEPTIONIST configura los horarios de un grupo antes de que
// abra inscripciones. El servicio de inscripciones (EnrollmentsService)
// verifica que el grupo tenga al menos un horario antes de permitir inscribirse.
//
// El endpoint sería algo como:
//   POST /schedules
//   Body: { "groupId": "abc-123", "day": "MONDAY", "startTime": "08:00", "endTime": "09:30" }
export class CreateScheduleDto {
  // ID del grupo al que se asigna el horario.
  //
  // Es un FK que referencia a Group.id. El servicio que consume este DTO
  // verificará que:
  // 1. El grupo exista
  // 2. Que el horario no cruce con otros horarios del MISMO grupo
  //    (ej. no se puede tener lunes 08:00-09:30 Y lunes 09:00-10:30)
  // 3. Que el horario no cruce con otros grupos del MISMO docente
  //    (el profesor no puede estar en dos lugares a la vez)
  //
  // MaxLength(30): los IDs cuid de Prisma tienen 25 caracteres por defecto,
  // así que 30 es más que suficiente con un pequeño margen.
  //
  // El Trim se aplica porque si el frontend envía " cmxabc123 " (con espacio),
  // la búsqueda en la BD fallaría sin el trim.
  @ApiProperty({
    example: 'ID_DEL_GRUPO',
    description: 'Identificador del grupo.',
  })
  // Trim automático: "  cmxabc123  " → "cmxabc123"
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()       // Debe ser texto (aunque "parezca" un ID, es un string cuid)
  @IsNotEmpty()     // No puede ser "" ni "   "
  @MaxLength(30)    // Máximo 30 caracteres (suficiente para un cuid de 25)
  groupId: string;

  // Día de la semana en que se imparte el grupo.
  //
  // IsIn(WEEK_DAYS) restringe el valor a los 7 días válidos.
  // Si el usuario envía 'MONDAY' en minúsculas ('monday'), 'MON' o cualquier
  // otro valor, la validación falla con 400 Bad Request.
  //
  // El @ApiProperty con "enum: WEEK_DAYS" muestra en Swagger las 7 opciones
  // válidas como un dropdown, facilitando la documentación interactiva.
  //
  // Nota: se usa string (no un enum de TypeScript) porque el DTO se serializa
  // a JSON y los enums de TypeScript no se traducen bien en la documentación
  // de Swagger. El schema Prisma usa el enum WeekDay, pero a nivel de API
  // se maneja como string con validación por lista.
  @ApiProperty({
    enum: WEEK_DAYS,  // Muestra las opciones válidas en Swagger
    example: 'MONDAY',
  })
  // Valida que el valor sea exactamente uno de los 7 días (case-sensitive)
  @IsIn(WEEK_DAYS)
  day: string;

  // Hora de inicio del horario en formato HH:mm (24 horas).
  //
  // Ejemplos válidos: "08:00", "09:30", "14:00", "23:59"
  // Ejemplos inválidos: "8:00" (sin cero a la izquierda), "25:00" (hora inexistente),
  //                    "08:60" (minuto inexistente), "0800" (sin dos puntos)
  //
  // El regex /^([01]\d|2[0-3]):[0-5]\d$/ se desglosa así:
  //   ^([01]\d|2[0-3])  → horas: 00-19 ([01] seguido de un dígito) o 20-23 (2 seguido de 0-3)
  //   :                 → literal dos puntos
  //   [0-5]\d           → minutos: 00-59 (primer dígito 0-5, segundo dígito 0-9)
  //   $                 → fin del string
  //
  // ¿Por qué string y no un tipo "Time" de JavaScript?
  // Porque JSON no tiene tipo de hora. El schema Prisma también almacena
  // startTime y endTime como String (no como Time), lo que da flexibilidad
  // de formato y evita problemas de zona horaria.
  //
  // Nota: el DTO NO valida que endTime > startTime. Esa verificación se hace
  // en el servicio (SchedulesService) porque requiere acceder a la BD para
  // detectar cruces con otros horarios del grupo o del docente.
  @ApiProperty({
    example: '08:00',
    description: 'Hora de inicio en formato HH:mm.',
  })
  @IsString()
  // Valida el formato HH:mm con regex
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  startTime: string;

  // Hora de finalización del horario en formato HH:mm (24 horas).
  //
  // Mismas reglas que startTime. El servicio verificará que:
  // - endTime > startTime (un horario no puede terminar antes de empezar)
  // - No hay solapamiento con otros horarios del mismo grupo
  // - No hay solapamiento con otros grupos del mismo docente
  //
  // Ejemplo de cruce que el servicio detectaría:
  //   Horario 1: Lunes 08:00 - 09:30
  //   Horario 2: Lunes 09:00 - 10:30  ← CRUCE (09:00 < 09:30)
  @ApiProperty({
    example: '09:30',
    description: 'Hora de finalización en formato HH:mm.',
  })
  @IsString()
  // Valida el formato HH:mm con regex (mismo que startTime)
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  endTime: string;
}   
// Decorador de Swagger para documentar propiedades en la documentación interactiva de la API.
// Cada @ApiProperty genera una "fila" en Swagger con el nombre del campo, su tipo,
// un ejemplo y una descripción. Los testers y frontend developers lo usan para
// saber qué enviar sin leer el código.
import { ApiProperty } from '@nestjs/swagger';
// Validadores de class-validator:
// - IsDateString:  verifica que el string sea una fecha válida en formato ISO 8601
// - IsNotEmpty:    verifica que el string no esté vacío ("" o "   " fallan)
// - IsNumber:      verifica que sea un número (con opción de limitar decimales)
// - IsString:      verifica que el valor sea de tipo texto
// - Max:           límite superior numérico
// - MaxLength:     longitud máxima de un string
// - Min:           límite inferior numérico
// - MinLength:     longitud mínima de un string
import {
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

// DTO para crear una obligación financiera (deuda) a un estudiante.
//
// ¿Qué es una "obligación" en este contexto?
// Es un cargo que el estudiante debe pagar: puede ser una mensualidad,
// un material didáctico, una cuota especial, etc. Al crearla, se genera
// una "deuda" que aparece en el panel del estudiante y que debe liquidar
// antes de la fecha límite (dueDate).
//
// Este DTO se usa en endpoints de administración (ADMIN o RECEPTIONIST)
// donde se cargan cargos manuales a un estudiante. No se usa para las
// obligaciones automáticas (inscripción, mensualidades) que se generan
// por código al inscribirse.
export class CreateObligationDto {
  // ID del estudiante al que se le asigna la obligación.
  //
  // Se usa el ID cuid (ej. "cmxdz568o00035gya8ucexeu0") en vez del email
  // o el nombre porque:
  // - Es inmutable (el email podría cambiar)
  // - Es único (no hay dos estudiantes con el mismo ID)
  // - Es corto y no expone información personal en la URL/body
  //
  // El servicio que consume este DTO verificará que:
  // 1. El ID corresponda a un estudiante real (no un profesor o admin)
  // 2. Que el estudiante esté activo
  @ApiProperty({
    example: 'cmxdz568o00035gya8ucexeu0',
    description: 'ID del estudiante que tendrá la obligación.',
  })
  @IsString()       // Debe ser texto (aunque "parezca" un ID, es un string cuid)
  @IsNotEmpty()     // No puede ser "" ni "   "
  studentId: string;

  // Descripción del concepto que se cobrará.
  //
  // Ejemplos válidos: "Material didáctico", "Cuota de examen", "Tercer trimestre".
  // Este texto se muestra al estudiante en su panel de pagos, por lo que
  // debe ser claro y descriptivo.
  //
  // MinLength(3): evita descripciones vacías o sin sentido como "a" o "x".
  //               Tres caracteres es el mínimo razonable ("Mat", "Cuota", etc.)
  // MaxLength(150): suficiente para una frase descriptiva sin ser un párrafo.
  //                 Si se necesitara más, sería un campo de "notas" aparte.
  @ApiProperty({
    example: 'Material didáctico',
    description: 'Descripción del concepto que se cobrará.',
    minLength: 3,
    maxLength: 150,
  })
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(150)
  description: string;

  // Importe (monto) de la obligación en pesos mexicanos (MXN).
  //
  // maxDecimalPlaces: 2 → permite valores como 850, 850.50, 0.01
  //                      pero rechaza 850.555 (tres decimales no son válidos
  //                      en moneda: un peso tiene 100 centavos, no 1000)
  //
  // Min(0.01) → el monto mínimo es 1 centavo. Un cargo de $0.00 no tiene
  //             sentido (no es una obligación, es un regalo).
  //
  // Max(99999999.99) → $99,999,999.99 MXN (~$5M USD). Es un límite
  //             razonable para un cargo académico. Si se necesitara más,
  //             algo estaría mal en el negocio.
  @ApiProperty({
    example: 850,
    description: 'Importe de la obligación en MXN.',
    minimum: 0.01,
    maximum: 99999999.99,
  })
  @IsNumber({ maxDecimalPlaces: 2 })  // Solo números con hasta 2 decimales
  @Min(0.01)                          // Mínimo: 1 centavo
  @Max(99999999.99)                   // Máximo: ~$100 millones MXN
  amount: number;

  // Fecha límite de pago (el día en que la obligación se vuelve "vencida"
  // si no se ha pagado).
  //
  // Formato esperado: YYYY-MM-DD (ej. "2026-12-20").
  //
  // strict: true → exige formato ISO 8601 estricto.
  //   Acepta:  "2026-12-20"
  //   Rechaza: "20/12/2026", "December 20, 2026", "2026-12-20T00:00:00Z"
  //
  // Nota: aunque el schema Prisma almacena dueDate como @db.Date (solo fecha),
  // el DTO lo recibe como string y el servicio lo convierte a Date antes de
  // guardarlo. Se usa string en el DTO (no Date) porque:
  // - JSON no tiene tipo "Date" (todo es string o número)
  // - El cliente envía "2026-12-20" como texto
  // - class-validator valida el formato antes de que llegue al servicio
  @ApiProperty({
    example: '2026-12-20',
    description: 'Fecha límite de pago en formato YYYY-MM-DD.',
  })
  @IsDateString({ strict: true })
  dueDate: string;
}   
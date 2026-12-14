// Transform: decorador de class-transformer que modifica el valor ANTES de que
// los validadores lo reciban. En este DTO se usa para eliminar espacios sobrantes
// del ID de obligación y de la referencia del comprobante.
//
// Ejemplo: si el frontend envía "  cmxabc123  " (con espacios),
// el Transform lo limpia a "cmxabc123" antes de la validación.
// Sin este trim, la búsqueda en la BD fallaría porque " cmxabc123 " ≠ "cmxabc123".
import { Transform } from 'class-transformer';
// ApiProperty: decorador de Swagger que documenta un campo REQUERIDO en la API.
// ApiPropertyOptional: igual pero indica que el campo es OPCIONAL (se muestra
// con "optional" en la documentación interactiva).
//
// Ambos generan una "fila" en Swagger con el nombre del campo, su tipo,
// un ejemplo y una descripción. Los testers y frontend developers lo usan
// para saber qué enviar sin leer el código.
import {
  ApiProperty,
  ApiPropertyOptional,
} from '@nestjs/swagger';
// Validadores de class-validator:
// - IsIn:         verifica que el valor esté en una lista de opciones permitidas
// - IsNotEmpty:   verifica que el string no esté vacío ("" o "   " fallan)
// - IsOptional:   permite que el campo no esté presente en el body sin marcar error
// - IsString:     verifica que el valor sea de tipo texto
// - MaxLength:    limita la cantidad máxima de caracteres
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

// DTO para registrar un pago MANUAL (en efectivo o transferencia bancaria)
// contra una obligación financiera.
//
// ¿Por qué "manual" y no "online"?
// El sistema tiene tres métodos de pago (según el enum PaymentMethod):
// - ONLINE:        procesado por la pasarela de pagos (Stripe, Mercado Pago, etc.)
// - CASH:          el estudiante entrega efectivo en recepción
// - BANK_TRANSFER: el estudiante hace una transferencia y la recepción verifica
//
// Este DTO se usa para los dos métodos MANUALES (CASH y BANK_TRANSFER).
// El método ONLINE no usa este DTO porque el flujo es diferente:
// la pasarela genera el pago automáticamente tras la transacción exitosa.
//
// ¿Quién lo usa?
// Un RECEPTIONIST (o ADMIN) en la ventanilla de pagos:
// 1. El estudiante llega a pagar en efectivo o presenta un comprobante de transferencia
// 2. La recepción busca la obligación y registra el pago con este DTO
// 3. El sistema crea el Payment con status PENDING
// 4. Un ADMIN verifica y aprueba el pago (status → APPROVED)
//
// Nota: NO se incluye el monto (amount) en este DTO porque el monto
// lo determina la obligación, no el usuario. El servicio calculará
// automáticamente el monto pendiente (obligation.amount - pagos_previos)
// para evitar errores de digitación.
export class CreateManualPaymentDto {
  // ID de la obligación que se va a pagar.
  //
  // Es un FK que referencia a Obligation.id. El servicio que consume
  // este DTO verificará que:
  // 1. La obligación exista
  // 2. Que esté en estado PENDING o OVERDUE (no se puede pagar una ya PAID)
  // 3. Que el monto pendiente sea mayor a 0 (no se puede pagar $0)
  //
  // MaxLength(30): los IDs cuid de Prisma tienen 25 caracteres por defecto,
  // así que 30 es más que suficiente con un pequeño margen.
  //
  // El Trim se aplica porque si el frontend envía " cmxabc123 " (con espacio),
  // la búsqueda en la BD fallaría sin el trim.
  @ApiProperty({
    example: 'cmxxxxxxxxxxxxxxxxxxxxxxx',
    description: 'ID de la obligación que se desea pagar.',
  })
  // Trim automático: "  cmxabc123  " → "cmxabc123"
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()       // Debe ser texto (aunque "parezca" un ID, es un string cuid)
  @IsNotEmpty()     // No puede ser "" ni "   "
  @MaxLength(30)    // Máximo 30 caracteres (suficiente para un cuid de 25)
  obligationId: string;

  // Método de pago manual.
  //
  // IsIn(['CASH', 'BANK_TRANSFER']) restringe el valor a estas dos opciones.
  // Si el usuario envía 'ONLINE', 'cash' (minúsculas) o cualquier otro valor,
  // la validación falla con 400 Bad Request.
  //
  // ¿Por qué no incluir 'ONLINE'?
  // Porque ONLINE se procesa a través de la pasarela de pagos (un flujo
  // completamente diferente con webhooks, tokens de pago, etc.). Este DTO
  // es exclusivo para pagos que la recepción registra manualmente.
  //
  // El tipo 'CASH' | 'BANK_TRANSFER' (union type de TypeScript) garantiza
  // que en el código solo se puedan asignar estos dos valores, no cualquier string.
  @ApiProperty({
    enum: ['CASH', 'BANK_TRANSFER'],  // Muestra las opciones válidas en Swagger
    example: 'CASH',
    description: 'Método de pago manual.',
  })
  // Valida que el valor sea exactamente 'CASH' o 'BANK_TRANSFER' (case-sensitive)
  @IsIn(['CASH', 'BANK_TRANSFER'])
  method: 'CASH' | 'BANK_TRANSFER';

  // Referencia del comprobante de pago (opcional).
  //
  // ¿Cuándo se usa?
  // - BANK_TRANSFER: el estudiante presenta un comprobante de transferencia
  //   con un número de referencia (ej. "TRANSFER-2026-001", "FOLIO-ABC-123").
  //   La recepción lo registra aquí para trazabilidad y auditoría.
  // - CASH: generalmente no aplica (no hay comprobante), pero se permite
  //   por si la institución usa folios internos para pagos en efectivo.
  //
  // Es OPCIONAL porque:
  // - En efectivo no siempre hay referencia
  // - El comprobante puede digitalizarse después
  //
  // MaxLength(100): suficiente para cualquier número de folio, referencia
  // bancaria o código de comprobante.
  @ApiPropertyOptional({
    example: 'TRANSFER-2026-001',
    description: 'Referencia del comprobante, si existe.',
    maxLength: 100,
  })
  // IsOptional: si no viene "reference" en el JSON, no falla la validación.
  // Sin este decorador, class-validator marcaría el campo como requerido.
  @IsOptional()
  // Trim automático: si viene con espacios sobrantes, se limpian
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()       // Si sí viene, debe ser texto
  @MaxLength(100)   // Máximo 100 caracteres
  reference?: string;  // El "?" indica que es opcional en TypeScript (puede ser undefined)
}   
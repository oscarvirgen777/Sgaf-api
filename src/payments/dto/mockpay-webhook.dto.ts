// Validadores de class-validator:
// - IsIn:          verifica que el valor esté en una lista de opciones permitidas
// - IsISO8601:     verifica que el string sea una fecha válida en formato ISO 8601
//                  (ej. "2026-12-14T10:30:00.000Z")
// - IsNumber:      verifica que sea un número
// - IsObject:      verifica que el valor sea un objeto (no string, number, null, etc.)
// - IsOptional:    permite que el campo no esté presente en el body sin marcar error
// - IsString:      verifica que el valor sea de tipo texto
// - ValidateNested: valida un campo que es un DTO NESTED (otro objeto con sus propias
//                   reglas de validación). Sin este decorador, class-validator solo
//                   verificaría que "metadata" sea un objeto, pero NO validaría
//                   los campos internos (order_id, etc.)
import {
  IsIn,
  IsISO8601,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
// Type: decorador de class-transformer que le dice al ValidationPipe
// cómo "construir" el objeto anidado. Sin @Type, el ValidationPipe vería
// "metadata" como un plain object (objeto genérico) y no aplicaría
// los validadores de MockPayMetadataDto dentro de él.
//
// @Type(() => MockPayMetadataDto) → "convierte este campo a una instancia
// de MockPayMetadataDto antes de validar sus propiedades internas"
import { Type } from 'class-transformer';

// DTO interno (no se exporta) que representa el objeto "metadata"
// que la pasarela de pagos incluye en el webhook con datos del pedido.
//
// ¿Qué es "metadata" en un webhook de pagos?
// Es un objeto de clave-valor que el MERCHANT (tu API) envía al crear
// el pago en la pasarela, y que la pasarela "devuelve" en el webhook
// para que sepas a qué pedido/transacción corresponde el evento.
//
// Ejemplo de flujo:
// 1. Tu API crea un pago en la pasarela con:
//    { amount: 2000, metadata: { order_id: "obl_abc123" } }
// 2. El estudiante paga (o falla el pago)
// 3. La pasarela envía un webhook a tu API con:
//    { event: "payment.succeeded", metadata: { order_id: "obl_abc123" }, ... }
// 4. Tu API usa metadata.order_id para saber qué obligación actualizar
//
// Solo se valida order_id porque es el único campo que tu API necesita
// para correlacionar el webhook con una obligación en la BD.
class MockPayMetadataDto {
  // ID de la obligación (o "pedido") que se está pagando.
  // Es el campo que tu API envía al crear el pago y que la pasarela
  // devuelve en el webhook para que puedas identificar la transacción.
  @IsString()
  order_id: string;
}

// DTO para validar el payload de un WEBHOOK de la pasarela de pagos (mock).
//
// ¿Qué es un webhook?
// Es una notificación HTTP (POST) que la pasarela de pagos envía a tu API
// cuando ocurre un evento (pago exitoso, pago fallido, etc.). Es el
// mecanismo por el que tu API sabe que el pago se completó.
//
// ¿Por qué "Mock"?
// Este DTO valida el formato de un webhook SIMULADO (para desarrollo y
// pruebas). En producción, la pasarela real (Stripe, Mercado Pago, etc.)
// tendría un formato diferente y se necesitaría otro DTO. El mock permite
// probar el flujo completo sin depender de la pasarela real.
//
// Flujo completo del webhook:
// 1. Estudiante inicia pago → tu API crea la transacción en la pasarela
// 2. Estudiante completa el pago en la pasarela
// 3. Pasarela procesa y envía POST a tu endpoint /webhooks/mock-pay
// 4. Este DTO valida el payload
// 5. El servicio actualiza el Payment (status → APPROVED/REJECTED)
// 6. Si fue APPROVED, actualiza la Obligation (status → PAID)
export class MockPayWebhookDto {
  // Tipo de evento que notificó la pasarela.
  //
  // 'payment.succeeded' → el pago se completó correctamente
  // 'payment.failed'    → el pago falló (tarjeta rechazada, fondos insuficientes, etc.)
  //
  // Este campo es el "discriminator": el servicio lo usa para decidir
  // si marca el pago como APPROVED o REJECTED.
  @IsIn(['payment.succeeded', 'payment.failed'])
  event: string;

  // ID único de la transacción en la pasarela.
  //
  // Cada pasarela asigna un ID a sus transacciones (ej. "ch_abc123" en Stripe,
  // "OP-xyz789" en Mercado Pago). Se guarda en Payment.reference para
  // trazabilidad: si hay un problema, se puede buscar en la pasarela
  // con este ID.
  @IsString()
  id: string;

  // Monto de la transacción en la menor unidad de la moneda.
  //
  // Nota: algunas pasarelas envían el monto en CENTAVOS (ej. 200000 = $2000.00 MXN),
  // otras en pesos (2000.00). Este mock usa number genérico; el servicio
  // que lo consume debe saber cómo interpretarlo según la pasarela.
  @IsNumber()
  amount: number;

  // Código ISO 4217 de la moneda (ej. "MXN", "USD", "EUR").
  //
  // Se valida como string genérico (no IsIn) porque el mock podría
  // simular cualquier moneda. En producción se restringiría a las
  // monedas soportadas por la institución.
  @IsString()
  currency: string;

  // Estado final de la transacción desde la perspectiva de la pasarela.
  //
  // 'SUCCEEDED' → el dinero se capturó correctamente
  // 'FAILED'    → la transacción fue rechazada
  //
  // Nota: este campo es redundante con "event" en el mock (si event es
  // 'payment.succeeded', status debe ser 'SUCCEEDED'). En pasarelas reales,
  // "status" puede tener más valores (PENDING, PARTIALLY_REFUNDED, etc.),
  // pero el mock solo simula los dos estados terminales.
  @IsIn(['SUCCEEDED', 'FAILED'])
  status: string;

  // Motivo del fallo (solo presente cuando event = 'payment.failed').
  //
  // Ejemplos: "card_declined", "insufficient_funds", "expired_card",
  // "processing_error". Se muestra al estudiante para que sepa
  // por qué su pago no se completó.
  //
  // Es opcional porque en pagos exitosos no hay motivo de fallo.
  @IsOptional()
  @IsString()
  failure_reason?: string;

  // === METADATA (objeto anidado) ===
  //
  // El combo de tres decoradores es necesario para validar objetos anidados:
  //
  // 1. @IsObject()        → verifica que "metadata" sea un objeto (no null, string, etc.)
  // 2. @ValidateNested()  → le dice a class-validator que ENTRE en el objeto
  //                         y valide sus propiedades internas (order_id)
  // 3. @Type(() => MockPayMetadataDto) → le dice a class-transformer CÓMO
  //                         construir el objeto anidado (a qué clase pertenece)
  //
  // ¿Por qué los tres y no solo uno?
  // - Sin @IsObject: no se verifica que sea un objeto (podría ser "hola")
  // - Sin @ValidateNested: se verifica que sea objeto pero NO sus campos internos
  // - Sin @Type: class-transformer no sabe a qué clase instanciar el objeto,
  //   por lo que @ValidateNested no encuentra los validadores internos
  @IsObject()
  @ValidateNested()
  @Type(() => MockPayMetadataDto)
  metadata: MockPayMetadataDto;

  // Marca de la tarjeta (solo si el pago fue con tarjeta).
  //
  // Ejemplos: "visa", "mastercard", "amex", "discover".
  // Es opcional porque en pagos con transferencia o efectivo no hay tarjeta.
  // Se usa para mostrar un ícono en el recibo del estudiante.
  @IsOptional()
  @IsString()
  card_brand?: string;

  // Últimos 4 dígitos de la tarjeta (para mostrar en el recibo).
  //
  // Ejemplo: "4242". NUNCA se almacenan los 16 dígitos completos
  // (eso violaría PCI-DSS, el estándar de seguridad de datos de tarjetas).
  // Los últimos 4 son suficientes para que el estudiante reconozca
  // su tarjeta ("mi Visa que termina en 4242").
  @IsOptional()
  @IsString()
  last4?: string;

  // Teléfono del cliente (datos capturados en el checkout de la pasarela).
  //
  // Se incluye para verificación anti-fraude: si el teléfono no coincide
  // con el del estudiante en la BD, podría ser una alerta de seguridad.
  // En el mock es opcional porque no todas las pasarelas lo devuelven.
  @IsOptional()
  @IsString()
  customer_phone?: string;

  // Dirección del cliente (para verificación anti-fraude).
  //
  // Algunas pasarelas capturan la dirección de facturación en el checkout.
  // Se compara con la dirección registrada del estudiante como medida
  // adicional de seguridad.
  @IsOptional()
  @IsString()
  customer_address?: string;

  // Código postal del cliente (para verificación anti-fraude).
  //
  // Complementa customer_address. En México, los códigos postales
  // tienen 5 dígitos (ej. "83000" para Hermosillo).
  @IsOptional()
  @IsString()
  customer_zip?: string;

  // Fecha y hora en que la pasarela procesó el evento.
  //
  // Formato ISO 8601: "2026-12-14T10:30:00.000Z"
  //
  // Se valida con @IsISO8601 (no @IsDateString) porque los webhooks
  // de pasarelas siempre incluyen la HORA completa (no solo la fecha).
  //
  // ¿Para qué se usa?
  // - Auditoría: saber exactamente cuándo se procesó el pago
  // - Debugging: si hay discrepancias entre la fecha del pago y la
  //   fecha de verificación, se puede identificar el retraso
  // - Idempotencia: si el webhook se recibe dos veces (reintentos de
  //   la pasarela), se puede detectar por el timestamp + id
  @IsISO8601()
  created_at: string;
}   
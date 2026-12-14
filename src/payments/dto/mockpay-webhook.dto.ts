// ============================================================
// ARCHIVO: mockpay-webhook.dto.ts
// ============================================================
// DTO para validar las NOTIFICACIONES (webhooks) que MockPay
// envía a tu servidor cuando un pago cambia de estado.
//
// ¿Qué es un webhook?
//   Es una "notificación automática" que la pasarela de pago
//   (MockPay) envía a TU servidor cuando algo pasa:
//     - El cliente pagó → MockPay POSTea a /webhooks/mockpay
//     - El pago falló   → MockPay POSTea a /webhooks/mockpay
//
//   Tu servidor recibe un JSON que DEBE cumplir con esta
//   estructura. Si no cumple → 400 (el webhook se rechaza).
//
// ⚠️ DIFERENCIA con los otros DTOs del proyecto:
//   - CreateSubjectDto, CreateUserDto, etc. → los envía el
//     FRONTEND (el usuario en el navegador).
//   - MockPayWebhookDto → lo envía MOCKPAY (un servidor externo).
//
//   La lógica es la misma (validar estructura), pero el
//   "cliente" no es un humano: es otra API.

// ============================================================
// IMPORTS
// ============================================================

// @nestjs/swagger: documentación en Swagger UI.
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

// class-validator: validadores.
import {
  IsIn,           // Debe ser uno de los valores de una lista blanca
  IsISO8601,      // Debe ser una fecha en formato ISO 8601
  IsNumber,       // Debe ser un número
  IsObject,       // Debe ser un objeto (no string, no null)
  IsOptional,     // Si es null/undefined, se saltan los otros validadores
  IsString,       // Debe ser un string
  ValidateNested, // ⭐ Valida un OBJETO ANIDADO (otro DTO dentro)
} from 'class-validator';

// class-transformer:
//   @Type(() => MockPayMetadataDto)
//     → Le dice a class-transformer: "cuando veas la propiedad
//       `metadata`, conviértela a una instancia de MockPayMetadataDto".
//
//   ⚠️ @Type y @ValidateNested SIEMPRE van juntos.
//   - @Type → "convierte el JSON plano a una clase"
//   - @ValidateNested → "y luego valida los campos de esa clase"
//
//   Sin @Type, `metadata` sería un objeto plano ({ order_id: 'x' })
//   y @ValidateNested no sabría qué validadores aplicar.
//   Sin @ValidateNested, @Type convertiría pero NO validaría.
import { Type } from 'class-transformer';

// ============================================================
// DTO INTERNO: MockPayMetadataDto
// ============================================================
// ⭐ PATRÓN DE "DTO ANIDADO" (nested DTO)
//
// MockPay envía un campo `metadata` que es un OBJETO:
//   { "metadata": { "order_id": "cm123456789" } }
//
// En vez de validar `metadata.order_id` con un path largo,
// se crea una clase separada (MockPayMetadataDto) que define
// la estructura de ese objeto anidado.
//
// Ventajas:
//   - Reutilizable (si otro webhook también tiene metadata).
//   - Más legible (cada DTO describe UNA estructura).
//   - Swagger lo documenta como un "schema" separado.
//
// ⚠️ NO se exporta (no tiene `export`) porque solo se usa
//    internamente como tipo de la propiedad `metadata`.
//    Si otro archivo lo necesitara, se exportaría.
class MockPayMetadataDto {
  @ApiProperty({
    description: 'Identificador de la obligación relacionada con el pago.',
    example: 'cm123456789',
  })
  @IsString()
  // `order_id` es el ID de la OBLIGATION (deuda) que el
  // estudiante estaba pagando. Con este ID, tu backend sabe
  // EXACTAMENTE qué obligación marcar como "pagada".
  //
  // Flujo:
  //   1. Estudiante paga → MockPay procesa → MockPay envía webhook.
  //   2. Tu backend recibe el webhook con `metadata.order_id`.
  //   3. Busca la obligación por ese ID.
  //   4. La marca como PAID + crea el registro de payment.
  order_id: string;
}

// ============================================================
// DTO PRINCIPAL: MockPayWebhookDto
// ============================================================
// Define la estructura COMPLETA del JSON que MockPay envía
// en el body del POST /webhooks/mockpay.
//
// Ejemplo de payload real:
// {
//   "event": "payment.succeeded",
//   "id": "transaccion-prueba-001",
//   "amount": 2000,
//   "currency": "MXN",
//   "status": "SUCCEEDED",
//   "metadata": { "order_id": "cm123456789" },
//   "card_brand": "visa",
//   "last4": "4242",
//   "customer_phone": "6441234567",
//   "customer_address": "Ciudad Obregón, Sonora",
//   "customer_zip": "85000",
//   "created_at": "2026-12-14T10:30:00.000Z"
// }
export class MockPayWebhookDto {

  // ------------------------------------------------------------
  // event: "payment.succeeded" | "payment.failed"
  // ------------------------------------------------------------
  // Tipo de evento que MockPay está notificando.
  //
  // @IsIn([...]) → "lista blanca": solo acepta esos dos valores.
  // Si MockPay envía "payment.pending" → 400 (no lo esperas).
  //
  // ¿Por qué no un enum de TypeScript?
  //   Podrías usar: event: 'payment.succeeded' | 'payment.failed'
  //   Pero @IsIn ya lo restringe en runtime. El tipo `string`
  //   es más flexible si MockPay agrega eventos nuevos
  //   (solo hay que agregarlo al array de @IsIn).
  @ApiProperty({
    description: 'Tipo de evento notificado por la pasarela.',
    enum: ['payment.succeeded', 'payment.failed'],
    example: 'payment.succeeded',
  })
  @IsIn(['payment.succeeded', 'payment.failed'])
  event: string;

  // ------------------------------------------------------------
  // id: "transaccion-prueba-001"
  // ------------------------------------------------------------
  // Identificador ÚNICO de la transacción en MockPay.
  //
  // Se guarda en la BD para:
  //   1. Evitar duplicados (si MockPay reenvía el webhook,
  //      ya existe un payment con ese ID → se ignora).
  //   2. Trazabilidad ("¿qué transacción de MockPay generó
  //      este pago?").
  //
  // Es como un "ID externo": no lo generas tú, lo genera
  // MockPay. Tú solo lo almacenas.
  @ApiProperty({
    description: 'Identificador único de la transacción.',
    example: 'transaccion-prueba-001',
  })
  @IsString()
  id: string;

  // ------------------------------------------------------------
  // amount: 2000
  // ------------------------------------------------------------
  // Monto de la transacción (en la moneda indicada por `currency`).
  //
  // ⚠️ Nota: MockPay envía el monto como NÚMERO (no como string).
  //   Algunos gateways (Stripe) lo envían en "centavos" (200000
  //   = $2,000.00). MockPay lo envía en pesos directamente.
  //
  // Se usa para VERIFICAR que el pago cubre la obligación:
  //   if (amount < obligation.amount) → no aprobar.
  @ApiProperty({
    description: 'Monto de la transacción.',
    example: 2000,
  })
  @IsNumber()
  amount: number;

  // ------------------------------------------------------------
  // currency: "MXN"
  // ------------------------------------------------------------
  // Código de moneda según ISO 4217.
  //   MXN = Peso Mexicano
  //   USD = Dólar Americano
  //
  // En la práctica siempre será "MXN" (el sistema es para
  // México), pero se valida por si MockPay cambia la moneda.
  @ApiProperty({
    description: 'Código de moneda ISO 4217.',
    example: 'MXN',
  })
  @IsString()
  currency: string;

  // ------------------------------------------------------------
  // status: "SUCCEEDED" | "FAILED"
  // ------------------------------------------------------------
  // Estado FINAL de la transacción.
  //
  // Relación con `event`:
  //   event: "payment.succeeded" → status: "SUCCEEDED"
  //   event: "payment.failed"   → status: "FAILED"
  //
  // ¿Por qué están los dos?
  //   `event` → "qué pasó" (el tipo de notificación).
  //   `status` → "en qué estado quedó" (el resultado).
  //   Podrías usar solo uno, pero tener ambos te permite
  //   validar consistencia:
  //     if (event === 'payment.succeeded' && status !== 'SUCCEEDED')
  //       → algo está mal (loguear + rechazar).
  @ApiProperty({
    description: 'Estado final de la transacción.',
    enum: ['SUCCEEDED', 'FAILED'],
    example: 'SUCCEEDED',
  })
  @IsIn(['SUCCEEDED', 'FAILED'])
  status: string;

  // ------------------------------------------------------------
  // failure_reason?: "card_declined"
  // ------------------------------------------------------------
  // Motivo del rechazo (solo presente cuando status = "FAILED").
  //
  // Valores típicos:
  //   "card_declined"     → el banco rechazó la tarjeta
  //   "insufficient_funds"→ saldo insuficiente
  //   "expired_card"      → tarjeta vencida
  //
  // Se guarda en la BD para que el admin pueda ver
  // "¿por qué falló el pago?" sin tener que consultar a MockPay.
  @ApiPropertyOptional({
    description: 'Motivo del rechazo cuando el pago falla.',
    example: 'card_declined',
  })
  @IsOptional()  // ← solo viene si el pago FALLÓ
  @IsString()
  failure_reason?: string;

  // ------------------------------------------------------------
  // metadata: { order_id: "cm123456789" }
  // ------------------------------------------------------------
  // ⭐ ESTE ES EL CAMPO ANIDADO (el más "avanzado" del DTO).
  //
  // `metadata` es un OBJETO (no un string, no un número).
  // Para validarlo, se necesitan TRES decoradores:
  //
  //   @IsObject()
  //     → "debe ser un objeto" (no string, no null, no array).
  //     Es la validación "básica": ¿es un objeto?
  //
  //   @ValidateNested()
  //     → "y ahora valida los DENTRO del objeto" usando los
  //       validadores de MockPayMetadataDto.
  //     Sin esto, @IsObject() pasaría pero no se validaría
  //     que `order_id` exista y sea string.
  //
  //   @Type(() => MockPayMetadataDto)
  //     → "convierte el JSON plano a una instancia de
  //        MockPayMetadataDto" ANTES de validar.
  //     Sin esto, `metadata` sería `{ order_id: 'x' }` (objeto
  //     plano) y @ValidateNested no sabría qué clase usar.
  //
  // ⚠️ EL ORDEN IMPORTA:
  //   1. @Type()        → convierte (class-transformer)
  //   2. @IsObject()    → valida que sea objeto (class-validator)
  //   3. @ValidateNested() → valida los campos internos (class-validator)
  //
  // En la práctica, el orden de los decoradores de class-validator
  // no importa, pero @Type() debe estar presente (aunque aparezca
  // antes o después, class-transformer lo procesa en su fase).
  @ApiProperty({
    description: 'Información de la obligación relacionada con el pago.',
    type: MockPayMetadataDto,  // ← Swagger usa esto para documentar el schema anidado
    example: {
      order_id: 'cm123456789',
    },
  })
  @IsObject()
  @ValidateNested()
  @Type(() => MockPayMetadataDto)
  metadata: MockPayMetadataDto;

  // ------------------------------------------------------------
  // card_brand?: "visa"
  // ------------------------------------------------------------
  // Marca de la tarjeta (información opcional de MockPay).
  // Valores: "visa", "mastercard", "amex", etc.
  // Útil para reportes ("¿cuántos pagan con visa vs mastercard?").
  @ApiPropertyOptional({
    description: 'Marca de la tarjeta utilizada.',
    example: 'visa',
  })
  @IsOptional()
  @IsString()
  card_brand?: string;

  // ------------------------------------------------------------
  // last4?: "4242"
  // ------------------------------------------------------------
  // Últimos 4 dígitos de la tarjeta.
  //
  // ⚠️ Seguridad: NUNCA se guarda el número completo de la
  //    tarjeta (violación de PCI-DSS). Solo los últimos 4
  //    dígitos, para mostrar al usuario: "Tarjeta Visa •••• 4242".
  @ApiPropertyOptional({
    description: 'Últimos cuatro dígitos de la tarjeta.',
    example: '4242',
  })
  @IsOptional()
  @IsString()
  last4?: string;

  // ------------------------------------------------------------
  // customer_phone?: "6441234567"
  // ------------------------------------------------------------
  // Teléfono del cliente (datos que MockPay captura al pagar).
  // Se guarda para contacto/verificación si hiciera falta.
  @ApiPropertyOptional({
    description: 'Teléfono del cliente.',
    example: '6441234567',
  })
  @IsOptional()
  @IsString()
  customer_phone?: string;

  // ------------------------------------------------------------
  // customer_address?: "Ciudad Obregón, Sonora"
  // ------------------------------------------------------------
  // Dirección del cliente (opcional, la captura MockPay).
  @ApiPropertyOptional({
    description: 'Dirección del cliente.',
    example: 'Ciudad Obregón, Sonora',
  })
  @IsOptional()
  @IsString()
  customer_address?: string;

  // ------------------------------------------------------------
  // customer_zip?: "85000"
  // ------------------------------------------------------------
  // Código postal del cliente.
  // "85000" → Ciudad Obregón, Sonora.
  @ApiPropertyOptional({
    description: 'Código postal del cliente.',
    example: '85000',
  })
  @IsOptional()
  @IsString()
  customer_zip?: string;

  // ------------------------------------------------------------
  // created_at: "2026-12-14T10:30:00.000Z"
  // ------------------------------------------------------------
  // Fecha y hora en que MockPay creó el evento.
  //
  // @IsISO8601() → valida que sea una fecha en formato ISO 8601.
  //   Acepta: "2026-12-14T10:30:00.000Z" ✓
  //   Acepta: "2026-12-14T10:30:00+00:00" ✓
  //   Rechaza: "14/12/2026 10:30" ✗
  //
  // ⚠️ Diferencia con @IsDateString({ strict: true }) (usado en
  //    CreateUserDto):
  //      - @IsDateString → solo "YYYY-MM-DD" (fecha sin hora)
  //      - @IsISO8601    → fecha COMPLETA con hora y timezone
  //
  // Se usa para:
  //   - Ordenar pagos cronológicamente.
  //   - Detectar webhooks "retrasados" (si created_at es de
  //     hace 3 días, algo se tardó en MockPay).
  @ApiProperty({
    description: 'Fecha y hora de creación del evento en formato ISO 8601.',
    example: '2026-12-14T10:30:00.000Z',
  })
  @IsISO8601()
  created_at: string;
}   
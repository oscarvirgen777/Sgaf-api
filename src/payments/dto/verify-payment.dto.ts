// ApiProperty: decorador de Swagger que documenta el campo en la API interactiva.
// Muestra el nombre, tipo, ejemplo y descripción para que quien consuma la API
// sepa exactamente qué valor enviar.
import { ApiProperty } from '@nestjs/swagger';
// Validadores de class-validator:
// - IsIn:     verifica que el valor esté en una lista de opciones permitidas
// - IsString: verifica que el valor sea de tipo texto
import {
  IsIn,
  IsString,
} from 'class-validator';

// DTO para verificar (aprobar o rechazar) un pago manual.
//
// ¿Cuándo se usa?
// El flujo de pago manual tiene dos etapas:
//
//   ETAPA 1 (registro):  Un RECEPTIONIST registra el pago con CreateManualPaymentDto
//                        → se crea un Payment con status = PENDING
//
//   ETAPA 2 (verificación): Un ADMIN (o el mismo recepcionista, según la política)
//                        revisa el comprobante y decide:
//                        - APPROVED: el pago es válido → se marca como aprobado
//                        - REJECTED: el pago es inválido (comprobante falso, monto
//                          incorrecto, etc.) → se marca como rechazado
//
// Este DTO es el body de la ETAPA 2. El endpoint sería algo como:
//   POST /payments/:id/verify
//   Body: { "status": "APPROVED" }
//
// ¿Por qué un proceso de dos etapas y no aprobar directamente?
// Es una medida de control interno (segregación de funciones):
// - Quien REGISTRA el pago (recepcionista) no es necesariamente quien lo
//   VERIFICA (admin). Esto previene fraudes internos: un recepcionista
//   no puede registrar y aprobar su propio pago sin supervisión.
// - Si la institución es pequeña y el mismo persona hace ambas cosas,
//   el flujo sigue siendo el mismo (solo que la "verificación" es inmediata).
//
// ¿Por qué solo un campo (status)?
// El ID del pago ya viene en la URL (:id). No se necesita enviar nada más:
// la decisión binaria (aprobar/rechazar) es toda la información que el
// endpoint necesita. Si en el futuro se quisiera agregar un "motivo del
// rechazo" (ej. "comprobante ilegible"), se agregaría un campo opcional
// aquí.
export class VerifyPaymentDto {
  // Resultado de la verificación del pago.
  //
  // 'APPROVED' → el pago es válido. El servicio:
  //   1. Actualiza Payment.status → APPROVED
  //   2. Actualiza Payment.verifiedAt → ahora
  //   3. Actualiza Payment.verifiedById → ID del admin que verificó
  //   4. Si la obligación quedó totalmente pagada → Obligation.status → PAID
  //   5. Si el estudiante tenía suspension por deuda → reactiva la cuenta
  //
  // 'REJECTED' → el pago es inválido. El servicio:
  //   1. Actualiza Payment.status → REJECTED
  //   2. Actualiza Payment.verifiedAt → ahora
  //   3. Actualiza Payment.verifiedById → ID del admin que verificó
  //   4. NO modifica la obligación (sigue PENDING o OVERDUE)
  //   5. El estudiante puede intentar pagar de nuevo (nuevo Payment)
  //
  // IsIn(['APPROVED', 'REJECTED']) restringe el valor a estas dos opciones.
  // Si el usuario envía 'APPROVED' en minúsculas, 'pending', o cualquier
  // otro valor, la validación falla con 400 Bad Request.
  //
  // El tipo 'APPROVED' | 'REJECTED' (union type de TypeScript) garantiza
  // que en el código solo se puedan asignar estos dos valores literales,
  // no cualquier string. Esto da seguridad de compilación: si alguien
  // escribe dto.status === 'APPROVE' (sin D), TypeScript lo marca como error.
  @ApiProperty({
    enum: ['APPROVED', 'REJECTED'],  // Muestra las opciones válidas en Swagger
    example: 'APPROVED',
    description: 'Resultado de la verificación del pago.',
  })
  @IsString()  // Debe ser texto (aunque es un valor fijo, se valida el tipo primero)
  @IsIn(['APPROVED', 'REJECTED'])  // Solo estos dos valores (case-sensitive)
  status: 'APPROVED' | 'REJECTED';
}   
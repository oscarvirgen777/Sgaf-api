// Decoradores de NestJS para inyección de parámetros y enrutado HTTP:
// - Body:      extrae el cuerpo JSON de la petición (validado por el DTO)
// - Controller: define la ruta base de todos los endpoints de esta clase
// - Param:     extrae un valor de la URL (ej. /payments/abc-123 → "abc-123")
// - Patch:     método HTTP PATCH (actualización parcial de un recurso)
// - Post:      método HTTP POST (creación de datos / acciones)
// - Req:       da acceso al objeto "request" (aquí se usa para obtener datos inyectados por guards)
// - UseGuards: aplica guards de autenticación/autorización a un endpoint específico
//
// Nota: NO se aplica @UseGuards a nivel de clase porque cada endpoint
// usa un guard diferente:
// - /mockpay/checkout → RegistrationPaymentGuard (token temporal de inscripción)
// - /:id/reconcile-mockpay → JwtAuthGuard + RolesGuard (admin normal)
// - /manual → JwtAuthGuard + RolesGuard (admin/recepcionista)
// - /:id/verify → JwtAuthGuard + RolesGuard (admin/recepcionista)
//
// Si se pusiera @UseGuards(JwtAuthGuard, RolesGuard) en la clase,
// el endpoint /mockpay/checkout también lo aplicaría, pero ese endpoint
// NO usa un token JWT normal (usa un token temporal con purpose diferente).
// Por eso cada método declara sus propios guards.
import {
  Body,
  Controller,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
// Decoradores de Swagger para documentación automática:
// - ApiBearerAuth:  indica que se requiere token Bearer (documentación)
// - ApiOperation:   describe brevemente qué hace el endpoint (con summary + description)
// - ApiResponse:    documenta las respuestas esperadas (código HTTP + descripción)
// - ApiTags:        agrupa los endpoints por sección en la documentación
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

// Guard de autenticación estándar: valida el JWT normal (1 hora, HS256)
import { JwtAuthGuard } from '../auth/guards/jwt-auth/jwt-auth.guard';
// Guard de autorización: verifica que el rol esté en la lista de @Roles
import { RolesGuard } from '../auth/guards/roles/roles.guard';
// Decorador @Roles: declara qué roles pueden acceder al endpoint
import { Roles } from '../auth/decorators/roles.decorator';

// Servicio con la lógica de negocio de pagos:
// - Crear checkouts en la pasarela (MockPay)
// - Reconciliar pagos en línea (consultar la pasarela directamente)
// - Registrar pagos manuales (efectivo/transferencia)
// - Verificar (aprobar/rechazar) pagos manuales
import { PaymentsService } from './payments.service';
// DTO para registrar un pago manual (obligationId, method, reference?)
import { CreateManualPaymentDto } from './dto/create-manual-payment.dto';
// DTO para verificar un pago manual (status: APPROVED | REJECTED)
import { VerifyPaymentDto } from './dto/verify-payment.dto';
// Guard personalizado para el flujo de pago de inscripción:
// valida el token temporal (purpose: REGISTRATION_PAYMENT, 30 min)
// y verifica que exista una obligación de inscripción pendiente.
// Inyecta request.registrationPayment = { userId, studentId, obligationId }
import { RegistrationPaymentGuard } from './guards/registration-payment.guard';

// Agrupa estos endpoints bajo el tag "Pagos" en Swagger
@ApiTags('Pagos')
// Ruta base: /payments
//
// Nota: NO se aplica @ApiBearerAuth() a nivel de clase porque
// el endpoint /mockpay/checkout usa un token diferente (temporal de
// inscripción) y los demás usan el token JWT normal. Se aplica
// @ApiBearerAuth() individualmente en cada endpoint que lo necesita.
@Controller('payments')
export class PaymentsController {
  // Inyección del servicio de pagos
  constructor(
    private readonly paymentsService: PaymentsService,
  ) {}

  // POST /payments/mockpay/checkout
  //
  // Crea un checkout (pantalla de pago) en la pasarela MockPay para que
  // el estudiante pague su obligación de inscripción.
  //
  // FLUJO COMPLETO:
  // 1. El estudiante se registra → status = PENDING_APPROVAL
  // 2. El sistema genera la obligación de inscripción (category: ENROLLMENT)
  // 3. El estudiante recibe un token temporal (createRegistrationPaymentToken)
  // 4. El frontend llama a ESTE endpoint con el token temporal
  // 5. RegistrationPaymentGuard valida el token y la obligación pendiente
  // 6. El servicio crea la transacción en MockPay y retorna la URL del checkout
  // 7. El estudiante es redirigido a la pasarela para completar el pago
  // 8. MockPay envía un webhook → el sistema actualiza el Payment y la Obligation
  //
  // NO usa JwtAuthGuard porque el estudiante AÚN NO puede hacer login normal
  // (su cuenta está en PENDING_APPROVAL). Por eso usa el guard personalizado.
  @Post('mockpay/checkout')
  // Solo este endpoint usa RegistrationPaymentGuard (no el guard JWT estándar)
  @UseGuards(RegistrationPaymentGuard)
  // Documenta que se requiere token Bearer (aunque es un token temporal,
  // el formato del header es el mismo: "Authorization: Bearer <token>")
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Crear checkout de inscripción con MockPay',
    description:
      'Genera una transacción externa para pagar la obligación de inscripción pendiente del estudiante.',
  })
  @ApiResponse({
    status: 201,
    description: 'Checkout creado correctamente.',
  })
  @ApiResponse({
    status: 401,
    description: 'Token de pago de inscripción inválido o vencido.',
  })
  @ApiResponse({
    status: 409,
    description: 'Ya existe un pago pendiente para esta obligación.',
  })
  // El request ya tiene "registrationPayment" inyectado por el guard.
  // El handler solo necesita extraer el obligationId para pasarlo al servicio.
  createMockPayCheckout(
    @Req()
    request: {
      // Objeto inyectado por RegistrationPaymentGuard en el paso 5 de canActivate()
      registrationPayment: {
        userId: string;       // ID del usuario (para auditoría)
        studentId: string;    // ID del estudiante (para vincular el pago)
        obligationId: string; // ID de la obligación a pagar
      };
    },
  ) {
    // Solo se pasa el obligationId al servicio: el servicio ya puede
    // resolver el studentId desde la obligación (obligation.studentId)
    return this.paymentsService.createMockPayCheckout(
      request.registrationPayment.obligationId,
    );
  }

  // POST /payments/:id/reconcile-mockpay
  //
  // "Reconciliar" significa: consultar directamente a la pasarela (MockPay)
  // el estado de una transacción y actualizar el Payment en la BD según
  // lo que la pasarela reporte.
  //
  // ¿Cuándo se usa?
  // - El webhook de MockPay no llegó (falló la notificación)
  // - El admin quiere forzar una actualización del estado de un pago
  // - Hay una discrepancia entre lo que muestra la BD y la pasarela
  //
  // Es como un "sincronizar manual": el admin dice "mira a MockPay qué
  // pasó con este pago y actualiza la BD".
  //
  // Solo accesible por ADMIN: es una operación de mantenimiento que
  // puede modificar el estado financiero de un estudiante.
  @Post(':id/reconcile-mockpay')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Reconciliar un pago de MockPay',
    description:
      'Consulta la transacción directamente con MockPay, verifica sus datos y actualiza el pago pendiente. Exclusivo para administradores.',
  })
  @ApiResponse({
    status: 200,
    description: 'Resultado de la reconciliación.',
  })
  @ApiResponse({
    status: 401,
    description: 'Autenticación requerida.',
  })
  @ApiResponse({
    status: 403,
    description: 'Solo los administradores pueden reconciliar pagos.',
  })
  @ApiResponse({
    status: 404,
    description: 'Pago no encontrado.',
  })
  @ApiResponse({
    status: 409,
    description: 'La transacción no coincide o el pago ya fue procesado.',
  })
  reconcileMockPayPayment(
    // ID del Payment en la BD (no el ID de la transacción en MockPay).
    // El servicio usará Payment.reference para buscar en la pasarela.
    @Param('id') id: string,
  ) {
    return this.paymentsService.reconcileMockPayPayment(id);
  }

  // POST /payments/manual
  //
  // Registra un pago MANUAL (en efectivo o transferencia bancaria) en la
  // ventanilla de recepción.
  //
  // FLUJO:
  // 1. El estudiante llega a pagar en efectivo o presenta comprobante de transferencia
  // 2. El recepcionista busca la obligación del estudiante
  // 3. Llama a este endpoint con: { obligationId, method: 'CASH'|'BANK_TRANSFER', reference? }
  // 4. El servicio crea un Payment con status = PENDING
  // 5. Un admin (o el propio recepcionista) verifica y aprueba → PATCH /:id/verify
  //
  // El pago queda en PENDING hasta que se verifica. Esto es una medida
  // de control interno: quien registra no necesariamente es quien aprueba.
  @Post('manual')
  @UseGuards(JwtAuthGuard, RolesGuard)
  // Tanto ADMIN como RECEPTIONIST pueden registrar pagos manuales
  @Roles('ADMIN', 'RECEPTIONIST')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Registrar un pago en efectivo o transferencia',
    description:
      'Registra el pago como pendiente de verificación.',
  })
  @ApiResponse({
    status: 201,
    description: 'Pago manual registrado correctamente.',
  })
  @ApiResponse({
    status: 401,
    description: 'Autenticación requerida.',
  })
  @ApiResponse({
    status: 403,
    description:
      'Solo ADMIN o RECEPTIONIST pueden registrar pagos.',
  })
  createManualPayment(
    // Body validado por CreateManualPaymentDto:
    // - obligationId: ID de la obligación a pagar
    // - method: 'CASH' | 'BANK_TRANSFER'
    // - reference?: referencia del comprobante (opcional)
    @Body() dto: CreateManualPaymentDto,
  ) {
    return this.paymentsService.createManualPayment(dto);
  }

  // PATCH /payments/:id/verify
  //
  // Aprueba o rechaza un pago manual que está en estado PENDING.
  //
  // ¿Por qué PATCH y no POST?
  // Porque se está ACTUALIZANDO un recurso existente (el Payment),
  // no creando uno nuevo. El Payment ya existe (se creó en /manual),
  // aquí solo cambia su status de PENDING → APPROVED o REJECTED.
  //
  // FLUJO:
  // 1. Un admin/recepcionista revisa el comprobante del pago
  // 2. Si es válido → envía { status: 'APPROVED' }
  //    - El servicio actualiza Payment.status → APPROVED
  //    - Actualiza Payment.verifiedAt y Payment.verifiedById
  //    - Si la obligación quedó totalmente pagada → Obligation.status → PAID
  //    - Si el estudiante tenía suspensión por deuda → reactiva la cuenta
  // 3. Si es inválido → envía { status: 'REJECTED' }
  //    - El servicio actualiza Payment.status → REJECTED
  //    - La obligación NO se modifica (sigue PENDING/OVERDUE)
  //    - El estudiante puede intentar pagar de nuevo
  //
  // Se usa PATCH (no PUT) porque solo se modifica un aspecto del pago
  // (su verificación), no se reemplaza el pago completo.
  @Patch(':id/verify')
  @UseGuards(JwtAuthGuard, RolesGuard)
  // Tanto ADMIN como RECEPTIONIST pueden verificar pagos.
  // (En una institución más estricta, solo ADMIN podría aprobar
  // y RECEPTIONIST solo rechazar. Aquí se permite ambos a ambos.)
  @Roles('ADMIN', 'RECEPTIONIST')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Aprobar o rechazar un pago manual',
    description:
      'Solo permite verificar pagos en efectivo o transferencia.',
  })
  @ApiResponse({
    status: 200,
    description: 'Verificación procesada correctamente.',
  })
  @ApiResponse({
    status: 401,
    description: 'Autenticación requerida.',
  })
  @ApiResponse({
    status: 403,
    description:
      'No tienes permisos para verificar pagos.',
  })
  @ApiResponse({
    status: 404,
    description: 'Pago no encontrado.',
  })
  @ApiResponse({
    status: 409,
    description:
      'El pago ya fue procesado o no admite verificación manual.',
  })
  verifyPayment(
    // ID del Payment a verificar (el que está en estado PENDING)
    @Param('id') id: string,
    // El ID del usuario que verifica se pasa al servicio para
    // guardarlo en Payment.verifiedById (auditoría: quién aprobó)
    @Req()
    request: {
      user: { id: string };  // ID del admin/recepcionista que verifica
    },
    // Body con la decisión: { status: 'APPROVED' } o { status: 'REJECTED' }
    @Body() dto: VerifyPaymentDto,
  ) {
    return this.paymentsService.verifyPayment(
      id,
      request.user.id,  // Se guarda en Payment.verifiedById
      dto,
    );
  }
}   
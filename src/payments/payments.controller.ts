
// Decoradores de NestJS para inyección de parámetros y enrutado HTTP:
// - Body:      extrae el cuerpo JSON de la petición
// - Controller: define la ruta base de todos los endpoints
// - Get:       método HTTP GET
// - Param:     extrae un valor de la URL
// - Patch:     método HTTP PATCH
// - Post:      método HTTP POST
// - Req:       da acceso al objeto request
// - UseGuards: aplica guards de autenticación/autorización
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';

// Decoradores de Swagger para documentación automática
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

// Guard de autenticación estándar
import { JwtAuthGuard } from '../auth/guards/jwt-auth/jwt-auth.guard';

// Guard de autorización por roles
import { RolesGuard } from '../auth/guards/roles/roles.guard';

// Decorador @Roles
import { Roles } from '../auth/decorators/roles.decorator';

// Servicio con la lógica de negocio de pagos
import { PaymentsService } from './payments.service';

// DTO para registrar un pago manual
import { CreateManualPaymentDto } from './dto/create-manual-payment.dto';

// DTO para verificar un pago manual
import { VerifyPaymentDto } from './dto/verify-payment.dto';

// Guard personalizado para el flujo de pago de inscripción
import { RegistrationPaymentGuard } from './guards/registration-payment.guard';

// Agrupa estos endpoints bajo el tag "Pagos" en Swagger
@ApiTags('Pagos')
@Controller('payments')
export class PaymentsController {
  // Inyección del servicio de pagos
  constructor(
    private readonly paymentsService: PaymentsService,
  ) {}

  // GET /payments/my-obligations
  //
  // Consulta las obligaciones financieras del estudiante autenticado.
  //
  // El ID del estudiante se obtiene mediante el usuario del JWT.
  // No se recibe studentId desde el cliente.
  //
  // Devuelve:
  // - Obligaciones financieras.
  // - Historial de pagos.
  // - URL de MockPay para pagos ONLINE pendientes.
  @Get('my-obligations')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('STUDENT')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Consultar mis obligaciones y pagos',
    description:
      'Devuelve las obligaciones financieras del estudiante autenticado, su historial de pagos y el enlace para continuar pagos de MockPay pendientes.',
  })
  @ApiResponse({
    status: 200,
    description:
      'Estado de cuenta y obligaciones del estudiante.',
  })
  @ApiResponse({
    status: 401,
    description: 'Autenticación requerida.',
  })
  @ApiResponse({
    status: 403,
    description:
      'Solo los estudiantes pueden consultar este endpoint.',
  })
  @ApiResponse({
    status: 404,
    description:
      'No se encontró el perfil de estudiante.',
  })
  getMyObligations(
    @Req()
    request: {
      user: {
        id: string;
      };
    },
  ) {
    return this.paymentsService.getMyObligations(
      request.user.id,
    );
  }

  // POST /payments/mockpay/checkout
  //
  // Crea un checkout en MockPay para pagar la obligación de inscripción.
  //
  // Este endpoint utiliza un token temporal porque el estudiante
  // todavía puede tener su cuenta en PENDING_APPROVAL.
  @Post('mockpay/checkout')
  @UseGuards(RegistrationPaymentGuard)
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
  createMockPayCheckout(
    @Req()
    request: {
      registrationPayment: {
        userId: string;
        studentId: string;
        obligationId: string;
      };
    },
  ) {
    return this.paymentsService.createMockPayCheckout(
      request.registrationPayment.obligationId,
    );
  }

  // POST /payments/obligations/:obligationId/checkout
  //
  // Crea un checkout de MockPay para una obligación financiera
  // que ya fue registrada previamente en el sistema.
  //
  // Permite:
  // - ADMIN: cualquier obligación.
  // - RECEPTIONIST: cualquier obligación.
  // - STUDENT: únicamente sus propias obligaciones.
  //
  // FLUJO:
  // 1. El usuario inicia sesión normalmente.
  // 2. Obtiene el ID de una obligación financiera existente.
  // 3. Envía el ID mediante la URL.
  // 4. JwtAuthGuard valida el JWT.
  // 5. RolesGuard comprueba que tenga un rol autorizado.
  // 6. PaymentsService verifica la propiedad de la obligación si es STUDENT.
  // 7. Se crea el Payment y se solicita el checkout a MockPay.
  // 8. Se devuelve checkoutUrl para continuar con el pago.
  //
  // IMPORTANTE:
  // El monto nunca se recibe desde el cliente.
  // Se obtiene directamente de la obligación almacenada en PostgreSQL.
  @Post('obligations/:obligationId/checkout')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN', 'RECEPTIONIST', 'STUDENT')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Crear checkout para una obligación financiera',
    description:
      'Genera un checkout de MockPay para una obligación existente. Los estudiantes solo pueden pagar sus propias obligaciones.',
  })
  @ApiResponse({
    status: 201,
    description: 'Checkout de obligación financiera creado correctamente.',
  })
  @ApiResponse({
    status: 401,
    description: 'Autenticación requerida.',
  })
  @ApiResponse({
    status: 403,
    description:
      'El estudiante no puede generar checkouts para obligaciones de otros estudiantes.',
  })
  @ApiResponse({
    status: 404,
    description: 'No se encontró la obligación financiera.',
  })
  @ApiResponse({
    status: 409,
    description:
      'La obligación no admite pagos o ya existe un pago pendiente.',
  })
  @ApiResponse({
    status: 503,
    description: 'MockPay no está disponible.',
  })
  createObligationMockPayCheckout(
    @Param('obligationId') obligationId: string,
    @Req()
    request: {
      user: {
        id: string;
        role: string;
      };
    },
  ) {
    return this.paymentsService.createObligationMockPayCheckout(
      obligationId,
      request.user,
    );
  }

  // POST /payments/:id/reconcile-mockpay
  //
  // Consulta directamente a MockPay el estado de una transacción
  // y actualiza el Payment en la base de datos.
  //
  // Solo accesible por ADMIN.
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
    @Param('id') id: string,
  ) {
    return this.paymentsService.reconcileMockPayPayment(id);
  }

  // POST /payments/manual
  //
  // Registra un pago MANUAL (en efectivo o transferencia bancaria).
  //
  // El pago queda en PENDING hasta que se verifica.
  @Post('manual')
  @UseGuards(JwtAuthGuard, RolesGuard)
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
    @Body() dto: CreateManualPaymentDto,
  ) {
    return this.paymentsService.createManualPayment(dto);
  }

  // PATCH /payments/:id/verify
  //
  // Aprueba o rechaza un pago manual que está en estado PENDING.
  //
  // Solo permite verificar pagos en efectivo o transferencia.
  @Patch(':id/verify')
  @UseGuards(JwtAuthGuard, RolesGuard)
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
    @Param('id') id: string,
    @Req()
    request: {
      user: { id: string };
    },
    @Body() dto: VerifyPaymentDto,
  ) {
    return this.paymentsService.verifyPayment(
      id,
      request.user.id,
      dto,
    );
  }
}

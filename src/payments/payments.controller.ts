
import {
  Body,
  Controller,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';

import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

import { JwtAuthGuard } from '../auth/guards/jwt-auth/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';

import { PaymentsService } from './payments.service';
import { CreateManualPaymentDto } from './dto/create-manual-payment.dto';
import { VerifyPaymentDto } from './dto/verify-payment.dto';
import { RegistrationPaymentGuard } from './guards/registration-payment.guard';

@ApiTags('Pagos')
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly paymentsService: PaymentsService,
  ) {}

  // Crear checkout de inscripción mediante MockPay.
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

  // Reconciliar un pago en línea directamente con MockPay.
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

  // Registrar pago manual.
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

  // Aprobar o rechazar pago manual.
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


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
import { SimulateOnlinePaymentDto } from './dto/simulate-online-payment.dto';
import { CreateManualPaymentDto } from './dto/create-manual-payment.dto';
import { VerifyPaymentDto } from './dto/verify-payment.dto';

@ApiTags('Pagos')
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly paymentsService: PaymentsService,
  ) {}

  // Simular pago en línea
  @Post('simulate-online')
  @ApiOperation({
    summary: 'Simular pago en línea de inscripción',
    description:
      'Simula un pago académico. No procesa tarjetas ni dinero real.',
  })
  @ApiResponse({
    status: 201,
    description: 'Pago simulado procesado correctamente.',
  })
  simulateOnlinePayment(
    @Body() dto: SimulateOnlinePaymentDto,
  ) {
    return this.paymentsService.simulateOnlinePayment(dto);
  }

  // Registrar pago manual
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
    description: 'Solo ADMIN o RECEPTIONIST pueden registrar pagos.',
  })
  createManualPayment(
    @Body() dto: CreateManualPaymentDto,
  ) {
    return this.paymentsService.createManualPayment(dto);
  }

  // Aprobar o rechazar pago
  @Patch(':id/verify')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN', 'RECEPTIONIST')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Aprobar o rechazar un pago',
    description:
      'Registra quién verificó el pago y cuándo. Si se aprueba, liquida la obligación.',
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
    description: 'No tienes permisos para verificar pagos.',
  })
  @ApiResponse({
    status: 404,
    description: 'Pago no encontrado.',
  })
  @ApiResponse({
    status: 409,
    description: 'El pago ya fue procesado.',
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

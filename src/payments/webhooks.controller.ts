
import {
  Body,
  Controller,
  HttpCode,
  Post,
} from '@nestjs/common';

import {
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

import { PaymentsService } from './payments.service';
import { MockPayWebhookDto } from './dto/mockpay-webhook.dto';

@ApiTags('Webhooks')
@Controller('webhooks')
export class WebhooksController {
  constructor(
    private readonly paymentsService: PaymentsService,
  ) {}

  @Post('mockpay')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Recibir notificaciones de MockPay',
    description:
      'Verifica la transacción directamente con MockPay antes de actualizar el pago.',
  })
  @ApiResponse({
    status: 200,
    description: 'Notificación procesada.',
  })
  @ApiResponse({
    status: 400,
    description: 'Notificación inválida.',
  })
  @ApiResponse({
    status: 409,
    description: 'La transacción no coincide con el pago registrado.',
  })
  async receiveMockPayWebhook(
    @Body() payload: MockPayWebhookDto,
  ) {
    return this.paymentsService.processMockPayWebhook(payload);
  }
}

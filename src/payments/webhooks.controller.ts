
import {
  Body,
  Controller,
  HttpCode,
  Logger,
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
  private readonly logger = new Logger(WebhooksController.name);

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
    this.logger.log(
      `Notificación recibida: event=${payload.event}, status=${payload.status}`,
    );

    try {
      const result =
        await this.paymentsService.processMockPayWebhook(payload);

      this.logger.log(
        `Notificación procesada correctamente: event=${payload.event}`,
      );

      return result;
    } catch (error) {
      this.logger.error(
        `Error procesando notificación: ${
          error instanceof Error ? error.message : 'Error desconocido'
        }`,
      );

      throw error;
    }
  }
}

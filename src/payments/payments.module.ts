
import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';

import { PaymentsController } from './payments.controller';
import { WebhooksController } from './webhooks.controller';

import { PaymentsService } from './payments.service';
import { RegistrationPaymentGuard } from './guards/registration-payment.guard';

@Module({
  imports: [AuthModule],
  controllers: [
    PaymentsController,
    WebhooksController,
  ],
  providers: [
    PaymentsService,
    RegistrationPaymentGuard,
  ],
  exports: [PaymentsService],
})
export class PaymentsModule {}

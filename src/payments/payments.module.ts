
// Decorador @Module: define la estructura de un módulo de NestJS.
import { forwardRef, Module } from '@nestjs/common';

// AuthModule proporciona los guards y AuthService utilizados
// por los controladores y el guard de registro.
import { AuthModule } from '../auth/auth.module';

// Controlador principal de pagos.
import { PaymentsController } from './payments.controller';

// Controlador que recibe notificaciones de MockPay.
import { WebhooksController } from './webhooks.controller';

// Servicio con la lógica de negocio de pagos.
import { PaymentsService } from './payments.service';

// Guard que valida el token temporal de pago de inscripción.
import { RegistrationPaymentGuard } from './guards/registration-payment.guard';

@Module({
  // Importación diferida para resolver la dependencia circular:
  // AuthModule utiliza PaymentsService y PaymentsModule utiliza AuthService.
  imports: [
    forwardRef(() => AuthModule),
  ],

  // Controladores del módulo.
  controllers: [
    PaymentsController,
    WebhooksController,
  ],

  // Servicios y guards registrados.
  providers: [
    PaymentsService,
    RegistrationPaymentGuard,
  ],

  // Permite que otros módulos inyecten PaymentsService.
  exports: [
    PaymentsService,
  ],
})
export class PaymentsModule {}

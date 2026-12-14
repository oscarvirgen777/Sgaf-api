// Decorador @Module: define la estructura de un módulo de NestJS.
// Un módulo es la "caja" que agrupa controladores, servicios, guards
// y dependencias relacionadas con una misma funcionalidad.
import { Module } from '@nestjs/common';
// Se importa AuthModule para hacer disponibles los guards (JwtAuthGuard, RolesGuard)
// y el decorador @Roles que usan los controladores de pagos.
//
// El controlador PaymentsController tiene @UseGuards(JwtAuthGuard, RolesGuard)
// en la mayoría de sus endpoints (reconcile, manual, verify), por lo que
// necesita que estos providers estén registrados.
//
// Nota: el endpoint /mockpay/checkout NO usa JwtAuthGuard (usa
// RegistrationPaymentGuard), pero sí usa AuthService internamente
// (a través del guard), por lo que AuthModule también es necesario
// para que AuthService esté disponible.
import { AuthModule } from '../auth/auth.module';

// Controlador principal de pagos:
// - POST /payments/mockpay/checkout (crear checkout en pasarela)
// - POST /payments/:id/reconcile-mockpay (reconciliar pago en línea)
// - POST /payments/manual (registrar pago en efectivo/transferencia)
// - PATCH /payments/:id/verify (aprobar/rechazar pago manual)
import { PaymentsController } from './payments.controller';
// Controlador de webhooks de la pasarela (MockPay):
// - POST /payments/webhooks/mockpay (recibe notificaciones de la pasarela)
//
// Se separa en un controlador diferente porque:
// - Los webhooks NO requieren autenticación del usuario (los envía la pasarela)
// - La validación de seguridad es diferente (firma del webhook, no JWT)
// - Es una "puerta de entrada" externa que no sigue las reglas normales
//   de autorización por rol
import { WebhooksController } from './webhooks.controller';

// Servicio con la lógica de negocio de pagos:
// - Crear checkouts en la pasarela
// - Reconciliar pagos (consultar la pasarela directamente)
// - Registrar pagos manuales
// - Verificar (aprobar/rechazar) pagos manuales
// - Procesar webhooks (actualizar Payment y Obligation)
import { PaymentsService } from './payments.service';
// Guard personalizado para el flujo de pago de inscripción:
// valida el token temporal (purpose: REGISTRATION_PAYMENT, 30 min)
// y verifica que exista una obligación de inscripción pendiente.
//
// Se registra como PROVIDER (no solo se importa) porque:
// - El controlador lo inyecta con @UseGuards(RegistrationPaymentGuard)
// - El guard tiene dependencias propias (AuthService, PrismaService)
//   que NestJS debe resolver al crearlo
// - Si no se registrara aquí, NestJS no podría inyectar sus dependencias
//   y el guard fallaría en runtime
import { RegistrationPaymentGuard } from './guards/registration-payment.guard';

@Module({
  // Importa AuthModule para que:
  // 1. JwtAuthGuard y RolesGuard estén disponibles (los usa PaymentsController)
  // 2. AuthService esté disponible (la inyecta RegistrationPaymentGuard)
  // 3. El decorador @Roles funcione (lo usa PaymentsController)
  imports: [AuthModule],

  // Dos controladores en un solo módulo:
  // - PaymentsController: endpoints que requieren autenticación de usuario
  // - WebhooksController: endpoint que recibe notificaciones de la pasarela
  //
  // Ambos comparten el mismo servicio (PaymentsService), por lo que
  // tiene sentido agruparlos en un módulo.
  controllers: [
    PaymentsController,
    WebhooksController,
  ],

  // Providers registrados en este módulo:
  // - PaymentsService: lógica de negocio de pagos (inyectable en ambos controladores)
  // - RegistrationPaymentGuard: guard personalizado (inyectable en PaymentsController)
  //
  // Nota: WebhooksController NO tiene providers propios adicionales
  // porque solo usa PaymentsService (ya registrado arriba).
  providers: [
    PaymentsService,
    RegistrationPaymentGuard,
  ],

  // Exporta el servicio para que otros módulos puedan inyectarlo.
  // Por ejemplo:
  // - EnrollmentsModule podría necesitar verificar si una obligación
  //   fue pagada antes de reactivar una inscripción
  // - Un módulo de reportes podría necesitar consultar pagos para
  //   generar estados financieros
  //
  // No se exporta RegistrationPaymentGuard porque es específico
  // de este módulo (otros módulos no necesitan un guard de pago
  // de inscripción).
  exports: [PaymentsService],
})
export class PaymentsModule {}   
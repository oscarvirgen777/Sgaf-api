// Decorador @Module: define la estructura de un módulo de NestJS.
// Un módulo es la "caja" que agrupa controladores, servicios y dependencias
// relacionadas con una misma funcionalidad.
import { Module } from '@nestjs/common';
// Se importa AuthModule para hacer disponibles los guards (JwtAuthGuard, RolesGuard)
// y el decorador @Roles que usa el controlador de finanzas.
//
// El controlador FinancialsController tiene @UseGuards(JwtAuthGuard, RolesGuard)
// a nivel de clase, por lo que necesita que estos providers estén registrados.
// Al importar AuthModule (que los exporta en su exports: [...]), NestJS los
// hace disponibles dentro de este módulo.
import { AuthModule } from '../auth/auth.module';
// Controlador que expone los endpoints HTTP de finanzas:
// - POST /financials/obligations (crear obligación manual)
// - POST /financials/process-overdue (procesar vencimientos)
// - GET /financials/me (estado de cuenta del estudiante)
import { FinancialsController } from './financials.controller';
// Servicio con la lógica de negocio de finanzas:
// - Crear obligaciones manuales (categoría OTHER)
// - Procesar vencimientos (marcar OVERDUE, suspender/reactivar cuentas)
// - Consultar estado de cuenta del estudiante
import { FinancialsService } from './financials.service';

@Module({
  // Importa AuthModule para que los guards y el decorador @Roles estén
  // disponibles en el controlador. Sin este import, NestJS no podría
  // resolver las dependencias de JwtAuthGuard y RolesGuard.
  imports: [AuthModule],
  // Controlador que maneja las rutas HTTP de este módulo
  controllers: [FinancialsController],
  // Servicio registrado como provider (inyectable en el controlador)
  providers: [FinancialsService],
  // Exporta el servicio para que otros módulos puedan inyectarlo.
  // Por ejemplo, un módulo de reportes podría necesitar consultar
  // obligaciones para generar estados de cuenta agregados,
  // o el módulo de inscripciones podría verificar adeudos
  // antes de permitir una nueva inscripción.
  exports: [FinancialsService],
})
export class FinancialsModule {}   
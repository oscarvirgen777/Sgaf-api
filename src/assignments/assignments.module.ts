// Decorador @Module: define la estructura de un módulo de NestJS.
// Un módulo es la "caja" que agrupa controladores, servicios y dependencias
// relacionadas con una misma funcionalidad.
import { Module } from '@nestjs/common';
// Se importa AuthModule para hacer disponibles los guards (JwtAuthGuard, RolesGuard)
// y el decorador @Roles que usa el controlador de asignaciones.
// Sin este import, el controlador no podría verificar tokens ni roles.
import { AuthModule } from '../auth/auth.module';
// Controlador que expone los endpoints HTTP de actividades/entregas (LMS)
import { AssignmentsController } from './assignments.controller';
// Servicio con la lógica de negocio: crear actividades, recibir entregas, calificar
import { AssignmentsService } from './assignments.service';

@Module({
  // Importa AuthModule para que los guards y decoradores de autenticación/autorización
  // estén disponibles dentro de este módulo (NestJS necesita que el módulo que
  // exporta los providers se importe en el módulo que los consume)
  imports: [AuthModule],
  // Controladores que manejan las rutas HTTP de este módulo
  controllers: [AssignmentsController],
  // Servicios registrados como providers (inyectables en el controlador)
  providers: [AssignmentsService],
  // Exporta el servicio para que otros módulos puedan inyectarlo
  // (por ejemplo, un módulo de reportes podría querer consultar entregas)
  exports: [AssignmentsService],
})
export class AssignmentsModule {}   
// Decorador @Module: define la estructura de un módulo de NestJS
import { Module } from '@nestjs/common';
// Se importa AuthModule para reutilizar sus guards (JwtAuthGuard, RolesGuard) y decorador @Roles
import { AuthModule } from '../auth/auth.module';
// Controlador que expone los endpoints HTTP de períodos académicos
import { AcademicPeriodsController } from './academic-periods.controller';
// Servicio con la lógica de negocio (CRUD de períodos)
import { AcademicPeriodsService } from './academic-periods.service';

@Module({
  // AuthModule se importa para que los guards y el decorador @Roles estén disponibles
  // en el controlador de este módulo
  imports: [AuthModule],
  // Controladores que manejan las rutas HTTP de este módulo
  controllers: [AcademicPeriodsController],
  // Servicios registrados como providers (inyectables en el controlador y otros providers)
  providers: [AcademicPeriodsService],
  // Exporta el servicio para que otros módulos (ej. GroupsModule, EnrollmentsModule)
  // puedan inyectarlo sin reimportar este módulo completo
  exports: [AcademicPeriodsService],
})
export class AcademicPeriodsModule {}   
// Decorador @Module: define la estructura de un módulo de NestJS.
// Un módulo es la "caja" que agrupa controladores, servicios y dependencias
// relacionadas con una misma funcionalidad.
import { Module } from '@nestjs/common';
// Se importa AuthModule para hacer disponibles los guards (JwtAuthGuard, RolesGuard)
// y el decorador @Roles que usa el controlador de inscripciones.
//
// El controlador EnrollmentsController tiene @UseGuards(JwtAuthGuard, RolesGuard)
// y @Roles('STUDENT') a nivel de clase, por lo que necesita que estos providers
// estén registrados. Al importar AuthModule (que los exporta), NestJS los hace
// disponibles dentro de este módulo.
import { AuthModule } from '../auth/auth.module';
// Controlador que expone los endpoints HTTP de inscripciones
// (POST /enrollments/:groupId, GET /enrollments/me)
import { EnrollmentsController } from './enrollments.controller';
// Servicio con la lógica de negocio: inscribir estudiantes, verificar cupo,
// créditos, duplicidad y cruces de horario
import { EnrollmentsService } from './enrollments.service';

@Module({
  // Importa AuthModule para que los guards y el decorador @Roles estén
  // disponibles en el controlador. Sin este import, NestJS no podría
  // resolver las dependencias de JwtAuthGuard y RolesGuard.
  imports: [AuthModule],
  // Controlador que maneja las rutas HTTP de este módulo
  controllers: [EnrollmentsController],
  // Servicio registrado como provider (inyectable en el controlador)
  providers: [EnrollmentsService],
  // Exporta el servicio para que otros módulos puedan inyectarlo.
  // Por ejemplo, un módulo de reportes o de finanzas podría necesitar
  // consultar inscripciones activas para generar obligaciones o
  // verificar disponibilidad de cupo.
  exports: [EnrollmentsService],
})
export class EnrollmentsModule {}   
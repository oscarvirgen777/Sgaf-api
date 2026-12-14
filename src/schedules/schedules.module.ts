// Decorador @Module: define la estructura de un módulo de NestJS.
// Un módulo es la "caja" que agrupa controladores, servicios y dependencias
// relacionadas con una misma funcionalidad.
import { Module } from '@nestjs/common';
// Se importa AuthModule para hacer disponibles los guards (JwtAuthGuard, RolesGuard)
// y el decorador @Roles que usa el controlador de horarios.
//
// El controlador SchedulesController tiene @UseGuards(JwtAuthGuard, RolesGuard)
// a nivel de clase, por lo que necesita que estos providers estén registrados.
// Al importar AuthModule (que los exporta en su exports: [...]), NestJS los
// hace disponibles dentro de este módulo.
import { AuthModule } from '../auth/auth.module';
// Controlador que expone los endpoints HTTP de horarios:
// - POST /schedules (crear horario, solo ADMIN)
// - GET /schedules (listar horarios, todos los roles con filtro por rol)
// - GET /schedules/group/:groupId (consultar horarios de un grupo)
import { SchedulesController } from './schedules.controller';
// Servicio con la lógica de negocio de horarios:
// - Crear horarios (verificando cruces con el grupo y el docente)
// - Listar horarios con filtrado por rol del usuario
// - Consultar horarios de un grupo específico
import { SchedulesService } from './schedules.service';

@Module({
  // Importa AuthModule para que los guards y el decorador @Roles estén
  // disponibles en el controlador. Sin este import, NestJS no podría
  // resolver las dependencias de JwtAuthGuard y RolesGuard.
  imports: [AuthModule],
  // Controlador que maneja las rutas HTTP de este módulo
  controllers: [SchedulesController],
  // Servicio registrado como provider (inyectable en el controlador)
  providers: [SchedulesService],
  // Exporta el servicio para que otros módulos puedan inyectarlo.
  // Por ejemplo:
  // - EnrollmentsModule podría necesitar consultar horarios para verificar
  //   cruces antes de permitir una inscripción
  // - GroupsService (en GroupsModule) usa un lock compartido con
  //   SchedulesService (salt 824731909) para coordinar cambios de
  //   docente y creación de horarios
  exports: [SchedulesService],
})
export class SchedulesModule {}   
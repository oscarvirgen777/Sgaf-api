// Decorador @Module: define la estructura de un módulo de NestJS.
// Un módulo es la "caja" que agrupa controladores, servicios y dependencias
// relacionadas con una misma funcionalidad.
import { Module } from '@nestjs/common';
// Se importa AuthModule para hacer disponibles los guards (JwtAuthGuard, RolesGuard)
// y el decorador @Roles que usa el controlador de grupos.
//
// El controlador GroupsController tiene @UseGuards(JwtAuthGuard, RolesGuard)
// a nivel de clase, por lo que necesita que estos providers estén registrados.
// Al importar AuthModule (que los exporta en su exports: [...]), NestJS los
// hace disponibles dentro de este módulo.
import { AuthModule } from '../auth/auth.module';
// Controlador que expone los endpoints HTTP de grupos académicos:
// - POST /groups (crear grupo, solo ADMIN)
// - PATCH /groups/:id/teacher (reasignar docente, solo ADMIN)
// - GET /groups (listar grupos, todos los roles con filtro por rol)
// - GET /groups/:id (consultar grupo, todos los roles con verificación de acceso)
import { GroupsController } from './groups.controller';
// Servicio con la lógica de negocio de grupos:
// - Crear grupos (verificando materia, docente y periodo)
// - Reasignar docente (PATCH)
// - Listar y consultar grupos con filtrado por rol del usuario
import { GroupsService } from './groups.service';

@Module({
  // Importa AuthModule para que los guards y el decorador @Roles estén
  // disponibles en el controlador. Sin este import, NestJS no podría
  // resolver las dependencias de JwtAuthGuard y RolesGuard.
  imports: [AuthModule],
  // Controlador que maneja las rutas HTTP de este módulo
  controllers: [GroupsController],
  // Servicio registrado como provider (inyectable en el controlador)
  providers: [GroupsService],
  // Exporta el servicio para que otros módulos puedan inyectarlo.
  // Por ejemplo, el módulo de inscripciones (EnrollmentsModule) podría
  // necesitar consultar grupos para verificar cupo o disponibilidad,
  // o el módulo de actividades (AssignmentsModule) podría necesitar
  // verificar que un grupo pertenezca a un docente antes de crear tareas.
  exports: [GroupsService],
})
export class GroupsModule {}   
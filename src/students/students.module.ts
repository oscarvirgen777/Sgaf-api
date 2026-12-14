// ============================================================
// IMPORTS
// ============================================================

// @Module es el "contenedor" de una funcionalidad en NestJS.
// Agrupa los controllers, services y dependencias que pertenecen
// a un mismo dominio (en este caso: Estudiantes).
import { Module } from '@nestjs/common';

// AuthModule contiene los guards y proveedores de autenticación
// (JwtStrategy, RolesGuard, etc.).
// Lo importamos aquí para que los guards usados en el controller
// estén disponibles en este módulo.
// Sin este import, NestJS no sabría cómo resolver JwtAuthGuard
// ni RolesGuard cuando se ejecuten.
import { AuthModule } from '../auth/auth.module';

// El Controller: gestiona las rutas HTTP (recibe peticiones,
// devuelve respuestas). No contiene lógica de negocio.
import { StudentsController } from './students.controller';

// El Service: contiene la lógica de negocio (acceso a BD, reglas,
// transacciones). El controller le delega el trabajo.
import { StudentsService } from './students.service';

// ============================================================
// MÓDULO
// ============================================================

// @Module({ ... }) le dice a NestJS cómo "ensamblar" esta parte
// de la aplicación. Es como decir: "para funcionar, necesito X,
// Y y Z".
@Module({
  // ------------------------------------------------------------
  // imports: módulos EXTERNOS de los que dependo.
  // ------------------------------------------------------------
  // AuthModule exporta los providers de autenticación
  // (JwtStrategy, RolesGuard, etc.). Al importarlo, esos
  // providers quedan disponibles para los controllers y
  // services de ESTE módulo.
  //
  // Regla clave: un módulo solo puede usar lo que otro módulo
  // EXPORTA. Si AuthModule no exportara JwtStrategy, aquí no
  // podríamos usarla.
  imports: [AuthModule],

  // ------------------------------------------------------------
  // controllers: clases que manejan las rutas HTTP.
  // ------------------------------------------------------------
  // NestJS registrará todas las rutas de StudentsController:
  //   POST /students/register
  //   GET  /students
  //   POST /students/:id/approve
  controllers: [StudentsController],

  // ------------------------------------------------------------
  // providers: servicios que este módulo "crea y usa".
  // ------------------------------------------------------------
  // StudentsService se instancia una vez (singleton por defecto)
  // y se inyecta en StudentsController.
  //
  // Aquí también irían otros providers que necesites:
  //   - Repositorios de TypeORM
  //   - Otros services propios
  //   - Clases con @Injectable()
  providers: [StudentsService],

  // ------------------------------------------------------------
  // exports: lo que este módulo le "presta" a otros módulos.
  // ------------------------------------------------------------
  // Si otro módulo (ej: PaymentsModule) necesita usar
  // StudentsService, debe importar StudentsModule Y este
  // export es lo que le permite acceder al service.
  //
  // Si NO lo exportas, solo el controller de ESTE módulo
  // puede usarlo. Otros módulos no podrán inyectarlo.
  exports: [StudentsService],
})
export class StudentsModule {}   
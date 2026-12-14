// ============================================================
// IMPORTS
// ============================================================

// @Module: el "contenedor" de una funcionalidad en NestJS.
// Agrupa controllers, services y dependencias de un mismo dominio.
// Aquí: todo lo relacionado con "Usuarios" (personal interno).
import { Module } from '@nestjs/common';

// AuthModule: contiene los guards y proveedores de autenticación
// (JwtStrategy, RolesGuard, Reflector, etc.).
//
// ¿Por qué se importa aquí?
//   El UsersController usa @UseGuards(JwtAuthGuard, RolesGuard)
//   y @Roles('ADMIN') a nivel de clase. Para que NestJS resuelva
//   esos guards, los providers que los soportan deben estar
//   disponibles en ESTE módulo.
//
// AuthModule los EXPORTA, y al importarlo aquí, quedan accesibles.
// Sin este import → error:
//   "Nest can't resolve dependencies of JwtAuthGuard..."
import { AuthModule } from '../auth/auth.module';

// El Controller: gestiona las rutas HTTP.
// En este caso expone:
//   POST   /users
//   PATCH  /users/:id/suspend
//   PATCH  /users/:id/reactivate
//
// Todos protegidos: solo ADMIN puede acceder.
import { UsersController } from './users.controller';

// El Service: contiene la lógica de negocio (acceso a BD, reglas).
// El controller le delega el trabajo.
import { UsersService } from './users.service';

// ============================================================
// MÓDULO
// ============================================================

// @Module({ ... }) le dice a NestJS cómo ensamblar esta parte
// de la aplicación.
@Module({
  // ------------------------------------------------------------
  // imports: módulos EXTERNOS de los que dependo.
  // ------------------------------------------------------------
  // AuthModule exporta los providers de autenticación
  // (JwtStrategy, RolesGuard, Reflector, etc.).
  // Al importarlo, esos providers quedan disponibles para
  // los controllers y services de ESTE módulo.
  imports: [AuthModule],

  // ------------------------------------------------------------
  // controllers: clases que manejan las rutas HTTP.
  // ------------------------------------------------------------
  // NestJS registrará todas las rutas de UsersController:
  //   POST   /users
  //   PATCH  /users/:id/suspend
  //   PATCH  /users/:id/reactivate
  controllers: [UsersController],

  // ------------------------------------------------------------
  // providers: servicios que este módulo "crea y usa".
  // ------------------------------------------------------------
  // UsersService se instancia una vez (singleton por defecto)
  // y se inyecta en UsersController.
  providers: [UsersService],

  // ------------------------------------------------------------
  // ⚠️ NO HAY `exports` AQUÍ.
  // ------------------------------------------------------------
  // Comparando con los otros módulos:
  //
  //   StudentsModule  → exports: [StudentsService]
  //   SubjectsModule  → exports: [SubjectsService]
  //   UsersModule     → (sin exports)
  //
  // Esto significa que NINGÚN otro módulo puede inyectar
  // UsersService. Solo UsersController (dentro de este mismo
  // módulo) puede usarlo.
  //
  // ¿Es intencional? Probablemente sí:
  //   - StudentsService se exporta porque otros módulos
  //     (ej: PaymentsModule) necesitan buscar estudiantes
  //     para procesar pagos o aprobaciones.
  //   - SubjectsService se exporta porque EnrollmentsModule
  //     necesita buscar materias al inscribir.
  //   - UsersService NO se exporta porque crear/suspender
  //     usuarios es una acción autocontenida: ningún otro
  //     módulo necesita "hablar" con UsersService directamente.
  //
  // Si en el futuro otro módulo necesitara UsersService
  // (ej: para verificar si un usuario está activo antes
  // de permitirle algo), habría que agregar:
  //   exports: [UsersService]
})
export class UsersModule {}   
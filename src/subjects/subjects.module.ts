// ============================================================
// IMPORTS
// ============================================================

// @Module: el "contenedor" de una funcionalidad en NestJS.
// Agrupa controllers, services y dependencias de un mismo dominio.
// Aquí: todo lo relacionado con "Materias".
import { Module } from '@nestjs/common';

// AuthModule: contiene los guards y proveedores de autenticación
// (JwtStrategy, RolesGuard, etc.).
//
// ¿Por qué se importa aquí?
//   El SubjectsController usa @UseGuards(JwtAuthGuard, RolesGuard)
//   a nivel de clase. Para que NestJS pueda resolver esos guards,
//   los providers que los soportan (JwtStrategy, Reflector, etc.)
//   deben estar disponibles en ESTE módulo.
//
// AuthModule los EXPORTA, y al importarlo aquí, quedan accesibles.
// Sin este import → error de compilación:
//   "Nest can't resolve dependencies of JwtAuthGuard..."
import { AuthModule } from '../auth/auth.module';

// El Controller: gestiona las rutas HTTP.
// En este caso expone:
//   POST /subjects
//   GET  /subjects
//   GET  /subjects/:id
import { SubjectsController } from './subjects.controller';

// El Service: contiene la lógica de negocio (acceso a BD, reglas).
// El controller le delega el trabajo.
import { SubjectsService } from './subjects.service';

// ============================================================
// MÓDULO
// ============================================================

// @Module({ ... }) le dice a NestJS cómo ensamblar esta parte
// de la aplicación. Es la "receta" de dependencias.
@Module({
  // ------------------------------------------------------------
  // imports: módulos EXTERNOS de los que dependo.
  // ------------------------------------------------------------
  // AuthModule exporta los providers de autenticación
  // (JwtStrategy, RolesGuard, Reflector, etc.).
  // Al importarlo, esos providers quedan disponibles para
  // los controllers y services de ESTE módulo.
  //
  // Regla: un módulo solo puede usar lo que otro EXPORTA.
  // Si AuthModule no exportara JwtStrategy, aquí no podríamos
  // usarla y NestJS fallaría al resolver dependencias.
  imports: [AuthModule],

  // ------------------------------------------------------------
  // controllers: clases que manejan las rutas HTTP.
  // ------------------------------------------------------------
  // NestJS registrará todas las rutas de SubjectsController:
  //   POST /subjects
  //   GET  /subjects
  //   GET  /subjects/:id
  controllers: [SubjectsController],

  // ------------------------------------------------------------
  // providers: servicios que este módulo "crea y usa".
  // ------------------------------------------------------------
  // SubjectsService se instancia una vez (singleton por defecto)
  // y se inyecta en SubjectsController.
  //
  // Si SubjectsService necesitara otros services (ej: PrismaService),
  // esos providers irían aquí O se importarían desde otro módulo.
  providers: [SubjectsService],

  // ------------------------------------------------------------
  // exports: lo que este módulo le "presta" a otros módulos.
  // ------------------------------------------------------------
  // Si otro módulo (ej: EnrollmentsModule) necesita usar
  // SubjectsService (para buscar materias al inscribir un estudiante),
  // debe importar SubjectsModule Y este export es lo que le
  // permite acceder al service.
  //
  // Si NO lo exportas, solo SubjectsController puede usarlo.
  // Otros módulos no podrán inyectarlo.
  exports: [SubjectsService],
})
export class SubjectsModule {}   
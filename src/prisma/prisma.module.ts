// Global: decorador que marca el módulo como "global". Un módulo global
// exporta sus providers a TODA la aplicación sin necesidad de que cada
// módulo los importe explícitamente.
//
// ¿Por qué PrismaService es global?
// Porque prácticamente CADA servicio del proyecto necesita acceso a la BD:
// AcademicPeriodsService, AssignmentsService, EnrollmentsService,
// FinancialsService, GroupsService, PaymentsService, AuthService, etc.
//
// Sin @Global(): cada módulo tendría que hacer:
//   imports: [PrismaModule]
//   providers: [PrismaService]  // o inyectarlo desde PrismaModule
//
// Con @Global(): basta con importar PrismaModule UNA VEZ en AppModule
// y PrismaService está disponible en todos los módulos automáticamente.
//
// Es una decisión de conveniencia: PrismaService no tiene estado,
// no tiene dependencias propias (solo la conexión a la BD), y es
// un "recurso compartido" similar a ConfigService o HttpModule.
//
// Module: decorador que define la estructura de un módulo de NestJS
import { Global, Module } from '@nestjs/common';
// El servicio que envuelve PrismaClient y se inyecta en todo el proyecto.
// Contiene la lógica de conexión (onModuleInit, onModuleDestroy)
// y expone el cliente Prisma como un provider inyectable.
import { PrismaService } from './prisma.service';

// @Global() hace que PrismaService esté disponible en TODOS los módulos
// sin necesidad de importarlo individualmente en cada uno.
@Global()
@Module({
  // PrismaService se registra como provider del módulo
  providers: [PrismaService],
  // Se exporta para que otros módulos puedan inyectarlo.
  // En un módulo @Global(), los exports están disponibles globalmente,
  // pero se declara explícitamente por claridad y consistencia.
  exports: [PrismaService],
})
export class PrismaModule {}   
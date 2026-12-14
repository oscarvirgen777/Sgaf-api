// ============================================================
// IMPORTS
// ============================================================

// @Module: el "contenedor" de una funcionalidad en NestJS.
// El AppModule es el módulo RAÍZ: es el punto de entrada de
// toda la aplicación. Aquí se "ensamblan" todos los módulos.
import { Module } from '@nestjs/common';

// @nestjs/config:
//   ConfigModule.forRoot() → carga las variables de entorno
//   (archivo .env) y las hace disponibles en toda la app
//   mediante el servicio `ConfigService`.
//
//   isGlobal: true → no hay que importarlo en cada módulo.
//   Al ser global, CUALQUIER service puede inyectar ConfigService
//   sin importar ConfigModule en su propio módulo.
//
//   envFilePath: '.env' → le dice dónde buscar las variables.
//   El archivo .env se ve así:
//     DATABASE_URL="postgresql://user:pass@localhost:5432/db"
//     JWT_SECRET="mi-secreto-super-largo"
//     PORT=3000
import { ConfigModule } from '@nestjs/config';

// @nestjs/schedule:
//   ScheduleModule.forRoot() → activa el sistema de "jobs"
//   programados (crontabs) de NestJS.
//
//   Permite ejecutar tareas automáticas en el backend,
//   por ejemplo:
//     @Cron('0 2 * * *')  // todos los días a las 2:00 AM
//     async markOverdue() {
//       // Marcar obligaciones como OVERDUE si pasaron la dueDate
//     }
//
//   Sin este módulo, los decoradores @Cron, @Interval, @Timeout
//   no funcionarían.
import { ScheduleModule } from '@nestjs/schedule';

// AppController / AppService: el "hola mundo" de NestJS.
// GET / → "Hello World!" (boilerplate, ver comentario en AppController).
import { AppController } from './app.controller';
import { AppService } from './app.service';

// ============================================================
// MÓDULOS DE INFRAESTRUCTURA
// ============================================================

// PrismaModule: envuelve PrismaService (el cliente de BD).
// Debe estar ANTES de los módulos de negocio porque todos
// ellos dependen de PrismaService.
//
// Internamente exporta PrismaService, así que al importarlo
// aquí, queda disponible globalmente (o al menos para todos
// los módulos que lo importen).
import { PrismaModule } from './prisma/prisma.module';

// AuthModule: contiene la estrategia JWT, guards (JwtAuthGuard,
// RolesGuard), decorators (@Roles) y AuthService.
//
// Debe estar ANTES de los módulos que usan guards, porque
// esos módulos lo importan para resolver las dependencias.
import { AuthModule } from './auth/auth.module';

// ============================================================
// MÓDULOS DE NEGOCIO (dominio)
// ============================================================

// Cada módulo representa un "mundo" de la aplicación:

// UsersModule → CRUD de personal (ADMIN, RECEPTIONIST, TEACHER)
//              + suspensión/reactivación de estudiantes.
import { UsersModule } from './users/users.module';

// StudentsModule → Registro público, consulta y aprobación
//                  de estudiantes.
import { StudentsModule } from './students/students.module';

// PaymentsModule → Gestión de pagos (registrar, aprobar,
//                  verificar que cubran el importe).
import { PaymentsModule } from './payments/payments.module';

// AcademicPeriodsModule → Ciclos escolares (ej: "2026-P", "2026-V").
//                        Definen el periodo al que pertenecen
//                        grupos, inscripciones y horarios.
import { AcademicPeriodsModule } from './academic-periods/academic-periods.module';

// SubjectsModule → Catálogo de materias (código, nombre, créditos,
//                  costos de inscripción y mensualidad).
import { SubjectsModule } from './subjects/subjects.module';

// GroupsModule → Grupos (una materia + periodo + maestro + horario).
//                Es la "unidad" a la que se inscribe un estudiante.
import { GroupsModule } from './groups/groups.module';

// SchedulesModule → Horarios (días y horas de cada grupo).
import { SchedulesModule } from './schedules/schedules.module';

// EnrollmentsModule → Inscripciones de estudiantes a grupos.
//                    Genera obligaciones de pago (cuota mensual).
import { EnrollmentsModule } from './enrollments/enrollments.module';

// AssignmentsModule → Asignación de maestros a grupos
//                    (quién da qué materia en qué grupo).
import { AssignmentsModule } from './assignments/assignments.module';

// FinancialsModule → Reportes financieros, estado de cuentas,
//                    adeudos, historial de pagos.
import { FinancialsModule } from './financials/financials.module';

// ============================================================
// MÓDULO RAÍZ
// ============================================================

// @Module({ ... }) → Le dice a NestJS cómo arrancar la aplicación.
//
// ⚠️ El ORDEN de los imports NO importa funcionalmente
//    (NestJS resuelve dependencias por grafo, no por orden).
//    Pero por convención se agrupa:
//    1. Configuración global (ConfigModule, ScheduleModule)
//    2. Infraestructura (PrismaModule, AuthModule)
//    3. Negocio (los demás)
@Module({
  imports: [
    // ----------------------------------------------------------
    // CONFIGURACIÓN GLOBAL
    // ----------------------------------------------------------

    // Carga .env y hace ConfigService disponible en TODOS los módulos.
    // isGlobal: true → no hay que importarlo en cada módulo.
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),

    // Activa el sistema de jobs programados (@Cron, @Interval).
    // Útil para tareas como marcar obligaciones como OVERDUE
    // o enviar recordatorios de pago.
    ScheduleModule.forRoot(),

    // ----------------------------------------------------------
    // INFRAESTRUCTURA
    // ----------------------------------------------------------

    // Conexión a la base de datos (Prisma).
    // Exporta PrismaService para que todos los módulos lo usen.
    PrismaModule,

    // Autenticación y autorización (JWT + Roles).
    // Exporta JwtStrategy, RolesGuard, Reflector, etc.
    AuthModule,

    // ----------------------------------------------------------
    // NEGOCIO (dominio)
    // ----------------------------------------------------------

    UsersModule,
    GroupsModule,
    SubjectsModule,
    AcademicPeriodsModule,
    StudentsModule,
    PaymentsModule,
    SchedulesModule,
    EnrollmentsModule,
    AssignmentsModule,
    FinancialsModule,
  ],

  // Controllers que NO pertenecen a ningún módulo de negocio.
  // En este caso, solo el AppController (boilerplate "Hello World").
  //
  // Si en el futuro agregas un endpoint global (ej: /health),
  // iría aquí o en un HealthModule.
  controllers: [AppController],

  // Providers que NO pertenecen a ningún módulo de negocio.
  // AppService es la dependencia de AppController.
  providers: [AppService],
})
export class AppModule {}   
// Decorador @Module: define la estructura de un módulo de NestJS.
// Un módulo es la "caja" que agrupa todo lo relacionado con una funcionalidad:
// controladores (rutas HTTP), servicios (lógica de negocio), guards (protección)
// y dependencias externas (módulos de terceros).
import { Module } from '@nestjs/common';
// ConfigModule: módulo de @nestjs/config que carga las variables de .env
// y las hace disponibles en toda la app. Se importa aquí (aunque probablemente
// ya esté importado globalmente en AppModule) para que useFactory pueda
// inyectar ConfigService sin errores de "dependency not found".
//
// ConfigService: servicio que permite leer variables de entorno de forma tipada.
// Se usa en el useFactory de JwtModule para obtener JWT_SECRET.
import { ConfigModule, ConfigService } from '@nestjs/config';
// JwtModule: módulo de @nestjs/jwt que proporciona el JwtService interno
// (con métodos .sign() y .verify()). Se configura aquí con el secreto y
// las opciones de firma que se usarán al generar tokens en AuthService.
import { JwtModule } from '@nestjs/jwt';
// PassportModule: módulo de @nestjs/passport que integra Passport.js con NestJS.
// Sin este módulo, las estrategias (JwtStrategy) y los guards (AuthGuard)
// no funcionarían. register({ defaultStrategy: 'jwt' }) establece que,
// por defecto, Passport usará la estrategia 'jwt' cuando un guard no
// especifique una estrategia explícita.
import { PassportModule } from '@nestjs/passport';

// Controlador que expone los endpoints de autenticación (/auth/login, /auth/profile, etc.)
import { AuthController } from './auth.controller';
// Servicio con la lógica de negocio: verificar credenciales, generar tokens
import { AuthService } from './auth.service';
// Módulo que registra las estrategias de Passport (JwtStrategy)
import { StrategiesModule } from './strategies/strategies.module';

// Guards que se exportan para que OTROS módulos los usen
// (AcademicPeriodsModule, AssignmentsModule, etc. los importan de aquí)
import { JwtAuthGuard } from './guards/jwt-auth/jwt-auth.guard';
import { RolesGuard } from './guards/roles/roles.guard';

@Module({
  imports: [
    // ConfigModule se importa para que ConfigService esté disponible
    // dentro del useFactory de JwtModule. Aunque en muchos proyectos
    // ConfigModule se importa globalmente (forRoot en AppModule),
    // importarlo aquí hace que la dependencia sea explícita y el módulo
    // sea autocontenido (funciona aunque se pruebe en aislamiento).
    ConfigModule,

    // PassportModule se registra con defaultStrategy: 'jwt'.
    // Esto significa que cualquier AuthGuard() sin parámetro usará
    // la estrategia 'jwt' por defecto. En la práctica, JwtAuthGuard
    // ya lo especifica explícitamente (AuthGuard('jwt')), pero esta
    // configuración es un "fallback" por si se agrega un guard genérico.
    PassportModule.register({
      defaultStrategy: 'jwt',
    }),

    // JwtModule.registerAsync: configuración asíncrona del módulo JWT.
    // Se usa "Async" (en vez de .register()) porque el secreto viene
    // de ConfigService, que es un servicio inyectado por NestJS (no un
    // valor estático conocido al momento de escribir el código).
    //
    // ¿Por qué no usar JwtModule.register({ secret: process.env.JWT_SECRET })?
    // Porque process.env se evalúa una sola vez al arrancar el proceso.
    // Con registerAsync + ConfigService, se puede:
    // - Cargar el secreto desde .env, AWS Secrets Manager, Vault, etc.
    // - Hacer tests inyectando un ConfigService mock
    // - Validar el secreto con lógica más compleja
    JwtModule.registerAsync({
      // Módulo que exporta ConfigService (para que useFactory pueda inyectarlo)
      imports: [ConfigModule],
      // Lista de servicios a inyectar en el useFactory
      inject: [ConfigService],
      // useFactory: función que NestJS ejecuta al arrancar para obtener
      // la configuración de JwtModule. Recibe los servicios listados en "inject".
      useFactory: (configService: ConfigService) => {
        // Lee el secreto de firma desde las variables de entorno
        const secret = configService.get<string>('JWT_SECRET');

        // Validación fail-fast: si el secreto no existe o es demasiado corto,
        // la app NO arranca. Es mejor detectar el problema al iniciar
        // que arrancar y fallar en el primer login.
        if (!secret || secret.length < 10) {
          throw new Error(
            'JWT_SECRET no está configurada correctamente.',
          );
        }

        // Objeto de configuración que JwtModule usará internally:
        return {
          // El secreto con el que se firman (sign) y verifican (verify) los tokens.
          // Debe ser el mismo secreto que usa JwtStrategy para validar.
          secret,
          // Opciones que se aplican cada vez que se genera un token con .sign():
          signOptions: {
            // expiresIn: 3600 → el token expira a los 3600 segundos (1 hora).
            // Después de ese tiempo, passport-jwt lo rechaza (ignoreExpiration: false).
            // El usuario deberá hacer login de nuevo para obtener un token fresco.
            expiresIn: 3600,
            // Algoritmo de firma: HS256 (HMAC + SHA-256).
            // "as const" le dice a TypeScript que es la literal 'HS256'
            // (no un string genérico), lo que permite tipado más estricto.
            // Debe coincidir con el algorithms: ['HS256'] de JwtStrategy.
            algorithm: 'HS256' as const,
          },
        };
      },
    }),

    // StrategiesModule: registra la JwtStrategy con Passport.
    // Sin este import, Passport no sabría cómo validar los tokens
    // y JwtAuthGuard fallaría con "Unknown authentication strategy 'jwt'".
    StrategiesModule,
  ],

  // Controladores que manejan las rutas HTTP de este módulo (/auth/*)
  controllers: [AuthController],

  // Servicios y guards registrados como providers de ESTE módulo.
  // - AuthService: lógica de login (verificar password, generar JWT)
  // - JwtAuthGuard: guard de autenticación (valida token)
  // - RolesGuard: guard de autorización (valida rol)
  providers: [
    AuthService,
    JwtAuthGuard,
    RolesGuard,
  ],

  // Exporta estos providers para que OTROS módulos los inyecten.
  //
  // ¿Por qué exportar los guards?
  // En NestJS, un guard registrado como provider en un módulo solo es
  // visible dentro de ese módulo. Al exportarlo, otros módulos que
  // importan AuthModule pueden usarlo en sus controladores:
  //
  //   // En AcademicPeriodsModule:
  //   imports: [AuthModule]  ← ahora puede inyectar JwtAuthGuard y RolesGuard
  //
  // Si no se exportaran, cada módulo tendría que re-registrar sus propios
  // guards o importar los archivos directamente, lo que rompería la
  // encapsulación del módulo de autenticación.
  exports: [
    AuthService,
    JwtAuthGuard,
    RolesGuard,
  ],
})
export class AuthModule {}   
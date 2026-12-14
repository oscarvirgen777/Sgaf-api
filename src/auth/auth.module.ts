
// Decorador @Module: define la estructura de un módulo de NestJS.
// Un módulo agrupa controladores, servicios, guards y dependencias.
import { forwardRef, Module } from '@nestjs/common';

// ConfigModule: carga las variables de entorno.
// ConfigService: permite consultar esas variables desde NestJS.
import { ConfigModule, ConfigService } from '@nestjs/config';

// JwtModule: proporciona el servicio para generar y verificar JWT.
import { JwtModule } from '@nestjs/jwt';

// PassportModule: integra Passport.js con NestJS.
import { PassportModule } from '@nestjs/passport';

// Controlador que expone los endpoints de autenticación.
import { AuthController } from './auth.controller';

// Servicio con la lógica de autenticación.
import { AuthService } from './auth.service';

// Módulo que registra las estrategias de Passport.
import { StrategiesModule } from './strategies/strategies.module';

// Guards que se exportan para que otros módulos puedan utilizarlos.
import { JwtAuthGuard } from './guards/jwt-auth/jwt-auth.guard';
import { RolesGuard } from './guards/roles/roles.guard';

// PaymentsModule: permite que AuthService utilice PaymentsService
// para generar automáticamente checkouts de obligaciones vencidas.
//
// forwardRef evita el problema de dependencia circular porque
// PaymentsModule también necesita importar AuthModule.
import { PaymentsModule } from '../payments/payments.module';

@Module({
  imports: [
    // ConfigModule permite utilizar ConfigService.
    ConfigModule,

    // Importación diferida para resolver la dependencia circular
    // entre AuthModule y PaymentsModule.
    forwardRef(() => PaymentsModule),

    // Configuración de Passport con JWT como estrategia predeterminada.
    PassportModule.register({
      defaultStrategy: 'jwt',
    }),

    // Configuración asíncrona del módulo JWT.
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],

      useFactory: (configService: ConfigService) => {
        // Obtener el secreto desde las variables de entorno.
        const secret = configService.get<string>('JWT_SECRET');

        // Validar que exista y tenga una longitud mínima.
        if (!secret || secret.length < 10) {
          throw new Error(
            'JWT_SECRET no está configurada correctamente.',
          );
        }

        return {
          secret,
          signOptions: {
            expiresIn: 3600,
            algorithm: 'HS256' as const,
          },
        };
      },
    }),

    // Registra la estrategia JWT de Passport.
    StrategiesModule,
  ],

  // Controladores de este módulo.
  controllers: [AuthController],

  // Servicios y guards registrados.
  providers: [
    AuthService,
    JwtAuthGuard,
    RolesGuard,
  ],

  // Permite que otros módulos utilicen estos providers.
  exports: [
    AuthService,
    JwtAuthGuard,
    RolesGuard,
  ],
})
export class AuthModule {}

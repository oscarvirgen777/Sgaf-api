// Decorador @Module: define la estructura de un módulo de NestJS
import { Module } from '@nestjs/common';
// La estrategia JWT que se registró en el archivo jwt.strategy.ts
import { JwtStrategy } from './jwt/jwt.strategy';

// Módulo que agrupa las estrategias de autenticación de Passport.js.
//
// ¿Por qué un módulo separado y no dentro de AuthModule?
// - Separación de responsabilidades: AuthModule maneja los endpoints
//   (login, register) y los guards; StrategiesModule solo registra
//   las estrategias que Passport necesita.
// - Si en el futuro se agregan más estrategias (Google, GitHub, refresh tokens),
//   se agregan aquí sin tocar AuthModule.
// - AuthModule importa StrategiesModule para que Passport pueda encontrar
//   la estrategia 'jwt' cuando JwtAuthGuard la solicita.
//
// Flujo de registro:
// 1. StrategiesModule registra JwtStrategy como provider
// 2. AuthModule importa StrategiesModule → NestJS crea la instancia de JwtStrategy
// 3. Al extender PassportStrategy(Strategy), Passport la registra internamente
//    con el nombre 'jwt'
// 4. Cuando JwtAuthGuard (AuthGuard('jwt')) se ejecuta, Passport busca
//    la estrategia 'jwt' y la usa para validar el token
@Module({
  // JwtStrategy se registra como provider: NestJS lo instancia
  // inyectándole PrismaService y ConfigService (sus dependencias)
  providers: [JwtStrategy],
  // Se exporta para que AuthModule (que importa StrategiesModule)
  // pueda acceder a la instancia. Sin este export, Passport no
  // encontraría la estrategia y JwtAuthGuard fallaría con un error
  // de "Unknown authentication strategy 'jwt'"
  exports: [JwtStrategy],
})
export class StrategiesModule {}   
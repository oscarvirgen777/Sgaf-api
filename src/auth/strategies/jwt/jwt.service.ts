// Injectable: marca la clase como proveedor que NestJS puede inyectar en otros componentes.
// Sin este decorador, NestJS no registraría la clase en el contenedor de DI
// (Dependency Injection) y no podría inyectarla en guards, strategies o controllers.
import { Injectable } from '@nestjs/common';

// Servicio para la gestión de JWT (JSON Web Tokens).
//
// Actualmente está VACÍO porque la funcionalidad de JWT está delegada
// en la JwtStrategy (que extiende PassportStrategy(Strategy)) y en el
// módulo @nestjs/jwt, que ya proporciona un JwtService interno.
//
// ¿Por qué existe esta clase vacía?
// - Sirve como "punto de extensión": si en el futuro necesitas lógica
//   adicional (ej. generar refresh tokens, revocar tokens, rotar secretos),
//   se agrega aquí sin tocar la strategy ni los guards.
// - Documenta la intención: deja claro que este módulo tiene un servicio
//   de JWT aunque por ahora no tenga métodos propios.
// - En algunos proyectos se usa para encapsular llamadas al JwtService
//   interno de @nestjs/jwt (sign, verify) y centralizar la configuración
//   (expiresIn, secret, issuer) en un solo lugar.
//
// Ejemplo de cómo podría verse en el futuro:
//   async generateAccessToken(user) {
//     return this.jwt.sign({ sub: user.id, role: user.role }, {
//       expiresIn: '15m',
//     });
//   }
@Injectable()
export class JwtService {}   
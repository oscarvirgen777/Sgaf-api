// Injectable: marca la clase como proveedor que NestJS puede inyectar en otros componentes
// (controladores, otros guards, services, etc.)
import { Injectable } from '@nestjs/common';
// AuthGuard: clase base de @nestjs/passport que encapsula todo el flujo de
// autenticación con Passport.js. Al extenderla con un nombre de estrategia ('jwt'),
// Passport sabe qué strategy invocar internamente.
//
// ¿Qué hace AuthGuard('jwt') por ti?
// 1. Recibe la petición entrante
// 2. Extrae el token del header Authorization: Bearer <token>
// 3. Lo pasa a la JwtStrategy (que tú definiste en auth.module)
// 4. La strategy verifica la firma, la expiración y extrae el payload (user.id, user.role, etc.)
// 5. Si todo está bien → Passport llama a request.login() y el guard deja pasar la petición
// 6. Si algo falla (token inválido, expirado, mal formato) → responde 401 Unauthorized
//    automáticamente, sin que tú tengas que escribir un solo if
import { AuthGuard } from '@nestjs/passport';

// Este guard es el "portero de autenticación" de toda la API.
// Se usa en los controladores con @UseGuards(JwtAuthGuard).
//
// Es intencionalmente minimalista (una línea de implementación) porque
// toda la lógica está en la JwtStrategy (donde se define cómo se valida
// el token, qué campos del payload se extraen, etc.). Separar la strategy
// del guard permite reutilizar la misma strategy en múltiples guards
// (ej. uno para API y otro para websockets) sin duplicar código.
//
// Flujo en una petición típica:
//   Client → POST /assignments/group/abc
//     → JwtAuthGuard: ¿hay token? ¿es válido? ¿no expiró?
//       → Sí → request.user = { id: 'xxx', role: 'TEACHER', ... }
//       → No  → 401 Unauthorized (se detiene aquí, nunca llega al handler)
//     → RolesGuard: ¿el role del token está en @Roles(...)?
//       → Sí → ejecuta el handler del controller
//       → No  → 403 Forbidden
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {}   
// CanActivate: interfaz que debe implementar cualquier guard personalizado de NestJS.
// Al implementarla, tu clase se convierte en un "portero" que NestJS ejecuta
// automáticamente antes de cada handler (o antes del controlador completo si se
// aplica a nivel de clase). Devolver true = dejar pasar; false = bloquear con 403.
//
// ExecutionContext: representa el contexto de la petición actual. Es la "ventana"
// desde la que un guard puede inspeccionar todo lo que está pasando:
// - ¿A qué método se está llamando?
// - ¿Qué usuario está autenticado?
// - ¿Qué metadata hay en la ruta?
//
// Injectable: marca la clase como proveedor inyectable por NestJS
import {
  CanActivate,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
// Reflector: servicio de NestJS que permite "leer" el metadata que se pegó
// con SetMetadata (en este caso, el que @Roles() pega con ROLES_KEY).
//
// Es la contraparte del decorador: @Roles() ESCRIBE el metadata,
// Reflector lo LEE. Sin Reflector, el guard no sabría qué roles exige la ruta.
import { Reflector } from '@nestjs/core';
// ROLES_KEY: la constante 'roles' que define el decorador @Roles.
// Se importa de aquí (no se escribe a mano) para que si alguien cambia
// el nombre de la clave en un solo lugar, el guard se actualice automáticamente.
import { ROLES_KEY } from '../../decorators/roles.decorator';

// Guard de autorización por roles.
// Se ejecuta DESPUÉS de JwtAuthGuard (el orden en @UseGuards importa):
//   1. JwtAuthGuard → ¿estás autenticado? (si no → 401)
//   2. RolesGuard   → ¿tienes el rol correcto? (si no → 403)
//
// Si se invirtiera el orden, RolesGuard intentaría leer request.user
// que aún no existiría (porque JwtAuthGuard no habría ejecutado aún).
@Injectable()
export class RolesGuard implements CanActivate {
  // Inyecta el Reflector para poder leer el metadata de cada ruta
  constructor(private readonly reflector: Reflector) {}

  // Método que NestJS invoca automáticamente antes de ejecutar el handler.
  // Debe retornar boolean: true = acceso permitido, false = 403 Forbidden.
  canActivate(context: ExecutionContext): boolean {
    // === PASO 1: ¿Qué roles exige esta ruta? ===
    //
    // getAllAndOverride busca el metadata con la clave ROLES_KEY ('roles')
    // en DOS niveles, con prioridad:
    //   1. context.getHandler() → el método específico (ej. @Roles('ADMIN') en create())
    //   2. context.getClass()   → el controlador completo (ej. @Roles('ADMIN') en la clase)
    //
    // "Override" significa: si el método tiene @Roles, ese gana sobre el de la clase.
    // Si NINGUNO tiene @Roles, devuelve null.
    //
    // Ejemplo:
    //   @Roles('ADMIN', 'TEACHER')  ← nivel clase (default)
    //   class FooController {
    //     @Roles('ADMIN')           ← nivel método (override)
    //     create() { ... }
    //     findAll() { ... }         ← hereda el de la clase
    //   }
    const requiredRoles = this.reflector.getAllAndOverride<string[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    // === PASO 2: ¿La ruta tiene restricciones de rol? ===
    // Si no hay @Roles en ningún nivel, la ruta es accesible para cualquier
    // usuario autenticado (JwtAuthGuard ya garantizó que hay token válido).
    // En ese caso, se deja pasar sin más verificación.
    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    // === PASO 3: ¿Quién es el usuario autenticado? ===
    //
    // context.switchToHttp() → obtiene el contexto HTTP (vs. WebSocket, RPC, etc.)
    // .getRequest() → el objeto "req" de Express/Fastify
    // .user → el objeto que JwtStrategy colocó en request.user
    //          (contiene: { id, email, role, ... } extraído del payload del JWT)
    const request = context.switchToHttp().getRequest();
    const user = request.user;

    // === PASO 4: ¿El rol del usuario está en la lista permitida? ===
    //
    // Boolean(user && ...) → si user es undefined (no debería pasar porque
    // JwtAuthGuard ya validó, pero es defensa en profundidad), retorna false.
    //
    // requiredRoles.includes(user.role) → comprueba si el rol del usuario
    // (ej. 'TEACHER') está en la lista permitida (ej. ['ADMIN', 'TEACHER']).
    //
    // Ejemplos:
    //   @Roles('ADMIN') con user.role = 'TEACHER'  → false → 403
    //   @Roles('ADMIN', 'TEACHER') con user.role = 'TEACHER' → true → pasa
    //   @Roles('ADMIN', 'TEACHER', 'STUDENT') con user.role = 'STUDENT' → true → pasa
    return Boolean(user && requiredRoles.includes(user.role));
  }
}   
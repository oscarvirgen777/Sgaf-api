// SetMetadata: función de NestJS que permite "etiquetar" una clase o método
// con un par clave-valor (metadata). Es como pegar un sticker en una ruta
// que dice "solo para estos roles". El guard (RolesGuard) luego lee ese sticker
// para decidir si deja pasar la petición o la bloquea.
//
// Flujo completo:
// 1. @Roles('ADMIN') pega el metadata { roles: ['ADMIN'] } en el método
// 2. La petición llega → JwtAuthGuard valida el token → RolesGuard se ejecuta
// 3. RolesGuard usa Reflector para leer el metadata con la clave ROLES_KEY
// 4. Compara el rol del usuario (del JWT) contra la lista guardada
// 5. Si coincide → deja pasar; si no → responde 403 Forbidden
import { SetMetadata } from '@nestjs/common';

// Clave (nombre) bajo la cual se guarda el metadata en la "etiqueta".
// Se exporta como constante para que RolesGuard la importe de aquí
// en vez de repetir el string 'roles' a mano (evita typos).
// Si el guard usara 'role' (sin S) y el decorator usa 'roles',
// el guard nunca encontraría el metadata y la ruta quedaría sin protección.
export const ROLES_KEY = 'roles';

// Decorador personalizado @Roles:
// Es una "fábrica de decoradores" → una función que recibe argumentos
// y devuelve un decorador. Esto permite usarlo con parámetros:
//
//   @Roles('ADMIN')              → solo ADMIN
//   @Roles('ADMIN', 'TEACHER')   → ADMIN o TEACHER
//   @Roles('ADMIN', 'RECEPTIONIST', 'TEACHER', 'STUDENT')  → todos
//
// El parámetro ...roles (rest parameter) captura todos los strings
// pasados y los junta en un array: ['ADMIN', 'TEACHER', ...]
//
// Internamente llama a SetMetadata(ROLES_KEY, roles) que hace:
//   Reflect.defineMetadata('roles', ['ADMIN', 'TEACHER'], target)
// Es decir, pega ese array como metadata en la clase o método decorado.
//
// Nota: este decorator por sí solo NO hace nada en runtime.
// Solo "almacena" información. Es RolesGuard (que usa Reflector)
// el que la lee y aplica la restricción.
export const Roles = (...roles: string[]) =>
  SetMetadata(ROLES_KEY, roles);   
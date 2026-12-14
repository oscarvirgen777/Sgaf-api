// ============================================================
// IMPORTS
// ============================================================

// Injectable → le dice a NestJS que puede instanciar e inyectar esta clase.
// ServiceUnavailableException → 503: "el servicio no está disponible".
//   Se usa cuando el backend SÍ está corriendo, pero una dependencia
//   externa (la BD) NO responde.
//
//   Diferencia con otros errores:
//     400 → "tú enviaste algo mal" (client error)
//     404 → "no existe" (client error)
//     500 → "algo rompió internamente" (server error genérico)
//     503 → "no puedo atender porque falta una dependencia" (server error específico)
import {
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

// PrismaService: acceso a la base de datos.
// Se inyecta aquí para verificar que la conexión a la BD funciona.
import { PrismaService } from './prisma/prisma.service';

// ============================================================
// SERVICIO
// ============================================================

// ⚠️ CAMBIO IMPORTANTE respecto al boilerplate original:
//
//   Antes (boilerplate de `nest new`):
//     getHello(): string {
//       return 'Hello World!';
//     }
//
//   Ahora (health check):
//     getHello(): Promise<object> {
//       // Verifica que la BD responde → devuelve estado
//     }
//
//   El controller (AppController) sigue llamando a `getHello()`,
//   pero ahora el resultado es un health check, no un "hola mundo".
//
//   ¿Para qué sirve?
//     1. Verificar que el servidor arrancó correctamente.
//     2. Verificar que la conexión a la BD está viva.
//     3. Usarlo como "liveness probe" en Kubernetes/Docker
//        (si devuelve 503, el orquestador sabe que hay un problema).
//     4. Diagnóstico rápido: "¿la API está caída o la BD?"
@Injectable()
export class AppService {

  // Se inyecta PrismaService para hacer la query de prueba.
  // En el boilerplate original no había ninguna dependencia;
  // aquí sí se necesita acceso a la BD.
  constructor(
    private readonly prisma: PrismaService,
  ) {}

  // ============================================================
  // GET /  (health check)
  // ============================================================
  // Ruta: GET http://localhost:3000/
  //
  // Flujo:
  //   1. Ejecutar una query trivial contra la BD (`SELECT 1`).
  //      Es la query más barata posible: no lee datos,
  //      solo verifica que la conexión está viva.
  //   2. Si responde → la BD está disponible → devolver 200.
  //   3. Si falla (timeout, BD caída, credenciales mal) →
  //      devolver 503 con un mensaje claro.
  //
  // ¿Por qué `SELECT 1` y no `SELECT * FROM users LIMIT 1`?
  //   - `SELECT 1` no accede a ninguna tabla: es instantáneo.
  //   - No consume I/O de disco.
  //   - Funciona en cualquier BD (Postgres, MySQL, SQLite).
  //   - Es el estándar de la industria para health checks.
  async getHello() {
    try {
      // `prisma.$queryRaw` → ejecuta SQL crudo (sin ORM).
      // El template literal (backticks) es la forma "segura"
      // de pasar parámetros en Prisma (evita SQL injection).
      //
      // `SELECT 1` → devuelve un array: [{ "?column?": 1 }]
      // No importa el resultado: solo importa que NO lance error.
      await this.prisma.$queryRaw`SELECT 1`;

      // Si llegamos aquí, la BD respondió.
      // Devolver un JSON con el estado del servicio.
      return {
        message: 'SGAF API funcionando correctamente.',
        status: 'ok',
        database: 'connected',
      };
    } catch {
      // `catch` sin variable → no necesitamos el objeto de error.
      // Solo sabemos que "algo falló" (timeout, conexión rechazada, etc.).
      //
      // 503 Service Unavailable:
      //   "El servidor está vivo (NestJS respondió), pero no puede
      //    completar la petición porque la BD no responde."
      //
      //   Es más informativo que un 500 genérico:
      //   - 500 → "algo rompió" (¿qué? ¿dónde?)
      //   - 503 → "la BD no está disponible" (causa clara)
      //
      //   El frontend o el orquestador (K8s, Docker Healthcheck)
      //   puede actuar en consecuencia:
      //     - Mostrar "servicio temporalmente no disponible" al usuario.
      //     - No reiniciar el contenedor (el problema es la BD, no el app).
      throw new ServiceUnavailableException({
        message: 'El servicio de base de datos no está disponible.',
        status: 'error',
      });
    }
  }
}   
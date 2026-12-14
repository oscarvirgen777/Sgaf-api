// Injectable: marca la clase como proveedor inyectable por NestJS
// OnModuleInit: interfaz de ciclo de vida. El método onModuleInit() se ejecuta
//               automáticamente cuando el módulo termina de inicializarse
//               (después de que todos los providers se crearon y se inyectaron).
//               Se usa aquí para abrir la conexión a la BD en el momento correcto.
// OnModuleDestroy: interfaz de ciclo de vida. El método onModuleDestroy() se
//               ejecuta cuando el módulo se destruye (ej. al hacer Ctrl+C,
//               o cuando NestJS cierra la app). Se usa para cerrar la conexión
//               limpiamente y evitar que el proceso Node.js se quede "colgado"
//               esperando sockets abiertos.
import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
// ConfigService: para leer DATABASE_URL desde las variables de entorno (.env)
import { ConfigService } from '@nestjs/config';
// PrismaPg: adaptador de Prisma para PostgreSQL (nuevo driver-based client, v5+).
// Encapsula la conexión a PostgreSQL usando el paquete 'pg' internamente.
// Se pasa al constructor de PrismaClient para que sepa cómo conectarse.
import { PrismaPg } from '@prisma/adapter-pg';
// PrismaClient: la clase base generada por Prisma en la ruta especificada
// en schema.prisma (output: "../src/generated/prisma"). Al extenderla,
// PrismaService hereda todos los métodos de acceso a datos (findUnique,
// create, update, $transaction, etc.) y se convierte en un provider
// inyectable por NestJS.
import { PrismaClient } from '../generated/prisma/client';

// Servicio global de acceso a la base de datos.
//
// ¿Por qué extender PrismaClient en vez de "componerlo" (private prisma = new PrismaClient())?
// - Al extenderlo, this.prisma.user.findUnique(...) se convierte en
//   this.user.findUnique(...) (más limpio en los servicios que lo inyectan)
// - Permite usar las interfaces de ciclo de vida de NestJS (OnModuleInit,
//   OnModuleDestroy) para controlar cuándo se abre y cierra la conexión
// - NestJS gestiona el ciclo de vida del provider: lo crea una vez,
//   lo inyecta donde se necesite, y lo destruye al cerrar la app
//
// ¿Por qué implementar OnModuleInit y OnModuleDestroy?
// - Sin onModuleInit: la conexión se abriría "lazy" (en la primera query),
//   lo que podría causar un delay en la primera petición
// - Sin onModuleDestroy: los sockets de PostgreSQL quedarían abiertos,
//   Node.js no terminaría el proceso, y en producción (Docker/K8s)
//   el contenedor no se cerraría limpiamente
//
// Al ser @Global() (en PrismaModule), este servicio está disponible
// en todos los módulos sin necesidad de importar PrismaModule en cada uno.
@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor(configService: ConfigService) {
    // Lee la URL de conexión a la base de datos desde las variables de entorno.
    // Formato esperado: "postgresql://usuario:password@host:puerto/base_de_datos"
    //
    // En .env:
    //   DATABASE_URL="postgresql://sgaf:sgaf123@localhost:5432/sgaf_db"
    const connectionString =
      configService.get<string>('DATABASE_URL');

    // Validación fail-fast: si DATABASE_URL no está configurada,
    // la app NO arranca. Es mejor detectar el problema al iniciar
    // que fallar en la primera query con un error confuso de Prisma.
    //
    // El error se lanza en el CONSTRUCTOR (no en onModuleInit) para
    // que NestJS lo capture durante la fase de creación de providers
    // y muestre un mensaje claro en la consola.
    if (!connectionString) {
      throw new Error(
        'DATABASE_URL no está configurada en las variables de entorno.',
      );
    }

    // Crea el adaptador de conexión a PostgreSQL.
    // PrismaPg internamente usa el paquete 'pg' (node-postgres) para
    // gestionar el pool de conexiones.
    //
    // El adaptador es la "puente" entre Prisma y el driver de BD.
    // En Prisma v5+ se separó la conexión del cliente para permitir
    // usar diferentes drivers (pg, mysql2, etc.) sin cambiar el código.
    const adapter = new PrismaPg({
      connectionString,
    });

    // super() inicializa el PrismaClient base con el adaptador.
    // A partir de aquí, this tiene todos los métodos de Prisma:
    // - this.user, this.student, this.group, etc. (modelos del schema)
    // - this.$connect(), this.$disconnect(), this.$transaction()
    // - this.$queryRaw(), this.$executeRaw()
    super({
      adapter,
    });
  }

  // Se ejecuta UNA VEZ cuando el módulo (y por tanto la app) termina
  // de inicializarse. Abre la conexión a la base de datos.
  //
  // ¿Por qué no conectar en el constructor?
  // Porque el constructor se ejecuta durante la fase de creación de
  // providers, y en ese momento no se garantiza que todas las
  // dependencias estén listas. onModuleInit se ejecuta DESPUÉS de
  // que todo el grafo de dependencias esté resuelto, por lo que es
  // el momento seguro para abrir conexiones externas.
  //
  // $connect() abre el pool de conexiones de PostgreSQL. Si la BD
  // no está disponible, lanza un error y la app no arranca (fail-fast).
  async onModuleInit() {
    await this.$connect();
  }

  // Se ejecuta cuando NestJS cierra la aplicación (señal SIGTERM, SIGINT,
  // o app.close()). Cierra todas las conexiones del pool.
  //
  // ¿Por qué es importante?
  // - Sin $disconnect(), los sockets TCP a PostgreSQL quedan abiertos
  // - Node.js no terminará el proceso porque hay handles activos
  // - En Docker/K8s, el contenedor no se detiene limpiamente y puede
  //   ser "kill -9" (forzado), perdiendo datos en transacciones abiertas
  //
  // $disconnect() cierra el pool de forma ordenada: espera a que las
  // transacciones activas terminen y luego cierra los sockets.
  async onModuleDestroy() {
    await this.$disconnect();
  }
}   
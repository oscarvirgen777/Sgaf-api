// ============================================================
// ARCHIVO: prisma.config.ts
// ============================================================
// Configuración del CLI de Prisma (comandos de línea de comandos).
//
// ¿Qué es Prisma?
//   Es un ORM (Object Relational Mapper) para Node.js/TypeScript.
//   Traduce llamadas como `prisma.user.create({ ... })` a SQL
//   y viceversa. Es el "puente" entre tu código y la BD.
//
// ¿Qué es este archivo?
//   Es la configuración del CLI de Prisma (la herramienta de
//   línea de comandos: `npx prisma migrate`, `npx prisma db seed`,
//   `npx prisma studio`, etc.).
//
// ⚠️ NO es lo mismo que `schema.prisma`:
//   - `prisma.config.ts` → configura el CLI (dónde está la BD,
//     dónde van las migraciones, cómo se ejecuta el seed).
//   - `schema.prisma`    → define el MODELO de datos (tablas,
//     campos, relaciones). Es el "dibujo" de la BD.
//
// Introducido en Prisma 6.18, obligatorio en Prisma 7.
// Se coloca en la RAÍZ del proyecto (junto a package.json).

// ============================================================
// IMPORTS
// ============================================================

// 'dotenv/config' → carga el archivo .env en process.env.
//
// ¿Por qué se necesita aquí?
//   El archivo .env contiene variables como:
//     DATABASE_URL="postgresql://user:pass@localhost:5432/sgaf"
//     JWT_SECRET="..."
//
//   Sin este import, `env('DATABASE_URL')` no encontraría la
//   variable y lanzaría un error.
//
//   Es el equivalente a "abrir el archivo .env y poner sus
//   valores en process.env" antes de que cualquier otra cosa
//   se ejecute.
import 'dotenv/config';

// 'prisma/config' → módulo oficial de Prisma para configurar el CLI.
//
//   defineConfig → función que "envuelve" tu configuración y le
//     da tipos de TypeScript (autocompletado, validación).
//     Es como decir: "esto es una config de Prisma, no un objeto
//     cualquiera".
//
//   env('VAR') → helper de Prisma para leer variables de entorno
//     de forma "type-safe". A diferencia de `process.env.VAR`
//     (que devuelve `string | undefined`), `env()` LANZA UN ERROR
//     si la variable no existe.
//
//     ⚠️ Esto es intencional: prefieres que el CLI falle AHORA
//     (con un mensaje claro: "DATABASE_URL is not defined") a
//     que falle después con un error confuso de conexión.
//
//     ⚠️ NO reemplaza a dotenv: sigue necesitando `import 'dotenv/config'`
//     para que las variables estén disponibles en process.env.
import { defineConfig, env } from 'prisma/config';

// ============================================================
// CONFIGURACIÓN
// ============================================================

export default defineConfig({

  // ------------------------------------------------------------
  // schema: ubicación del archivo de modelo de datos.
  // ------------------------------------------------------------
  // `schema.prisma` es el "dibujo" de la base de datos:
  //   - Define las tablas (modelos): User, Student, Subject, etc.
  //   - Define los campos y sus tipos.
  //   - Define las relaciones entre tablas.
  //   - Define enums, índices, constraints.
  //
  // El CLI lo lee para:
  //   - Generar el cliente (prisma generate).
  //   - Crear migraciones (prisma migrate dev).
  //   - Validar que el código y la BD estén en sync.
  //
  // Si tuvieras múltiples schemas (monorepo), podrías
  // apuntar a otro path.
  schema: 'prisma/schema.prisma',

  // ------------------------------------------------------------
  // migrations: configuración de migraciones y seed.
  // ------------------------------------------------------------
  migrations: {

    // Donde se guardan los archivos de migración SQL.
    //
    // Una "migración" es un archivo .sql que registra un
    // cambio en la BD:
    //   prisma/migrations/
    //     20260101_000000_create_user_table/
    //       migration.sql
    //     20260115_000000_add_student_table/
    //       migration.sql
    //
    // Al ejecutar `npx prisma migrate dev`, Prisma:
    //   1. Compara schema.prisma con la BD actual.
    //   2. Genera un .sql con las diferencias.
    //   3. Lo guarda en esta carpeta.
    //   4. Lo ejecuta contra la BD.
    //
    // Es un "historial" versionado: si dos desarrolladores
    // trabajan en el mismo proyecto, las migraciones se
    // aplican en orden (por nombre/timestamp).
    path: 'prisma/migrations',

    // Comando que se ejecuta con `npx prisma db seed`.
    //
    // El "seed" es un script que INSERTA datos iniciales
    // en la BD (ej: un admin por defecto, materias base,
    // un periodo académico).
    //
    // `tsx` → ejecuta TypeScript directamente (sin compilar
    // a JS antes). Es un "runtime" para TS.
    //
    // `prisma/seed.ts` → el script en sí. Probablemente se
    // ve así:
    //   import { PrismaClient } from '../generated/prisma/client';
    //   const prisma = new PrismaClient();
    //   async function main() {
    //     await prisma.user.upsert({ ... });  // crear admin
    //     await prisma.subject.create({ ... }); // crear materias
    //   }
    //   main();
    //
    // ⚠️ En Prisma 6, el seed se ejecutaba AUTOMÁTICAMENTE
    //    después de `prisma migrate dev` y `prisma migrate reset`.
    //    En Prisma 7, hay que ejecutarlo EXPLÍCITAMENTE:
    //    `npx prisma db seed`
    seed: 'tsx prisma/seed.ts',
  },

  // ------------------------------------------------------------
  // datasource: conexión a la base de datos.
  // ------------------------------------------------------------
  datasource: {

    // La URL de conexión a la BD.
    //
    // `env('DATABASE_URL')` lee la variable del .env:
    //   DATABASE_URL="postgresql://user:pass@localhost:5432/sgaf?schema=public"
    //
    // Formato de una URL de PostgreSQL:
    //   postgresql://USUARIO:CLAVE@HOST:PUERTO/BASE_DE_DATOS?ESQUEMA
    //
    // Si la variable NO existe → `env()` lanza un error:
    //   "Error: Environment variable not found: DATABASE_URL"
    //
    // ⚠️ En Prisma 7, la URL se configura SOLO aquí (no en
    //    schema.prisma). En Prisma 6, podía estar en ambos
    //    lugares (y si está en el config, se ignora la del schema).
    url: env('DATABASE_URL'),
  },
});   
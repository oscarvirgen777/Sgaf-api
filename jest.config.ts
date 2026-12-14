// ============================================================
// ARCHIVO: jest.config.ts
// ============================================================
// Configuración del runner de tests (Jest).
//
// ¿Qué es Jest?
//   Es el framework de testing que viene incluido por defecto
//   en NestJS. Permite escribir y ejecutar tests unitarios
//   (los archivos `.spec.ts` que viste en AppController.spec.ts).
//
// ¿Para qué sirve este archivo?
//   Le dice a Jest CÓMO ejecutar los tests:
//     - Dónde buscarlos.
//     - Cómo compilar TypeScript (usando ts-jest).
//     - Cómo resolver los "path aliases" de tsconfig.
//     - Dónde guardar los reportes de cobertura.
//
// Se ejecuta con:
//   npm test            → ejecuta todos los tests
//   npm run test:watch  → modo "watch" (re-ejecuta al guardar)
//   npm run test:cov    → ejecuta + genera reporte de cobertura

import type { Config } from 'jest';
// pathsToModuleNameMapper: convierte los "path aliases" de
// tsconfig.json al formato que Jest entiende.
//
// Ejemplo:
//   tsconfig.json tiene:
//     "paths": { "@app/*": ["src/*"] }
//
//   pathsToModuleNameMapper lo convierte a:
//     { "^@app/(.*)$": "<rootDir>/src/$1" }
//
//   Sin esto, Jest no sabría resolver `import { X } from '@app/auth'`.
import { pathsToModuleNameMapper } from 'ts-jest';
// typescript: se usa solo para LEER el tsconfig.json
// y extraer los path aliases. No se usa para compilar.
import ts from 'typescript';

// ============================================================
// LEER PATH ALIASES DE TSCONFIG
// ============================================================
// Los "path aliases" son atajos de importación que defines
// en tsconfig.json para no escribir rutas relativas largas:
//
//   // Sin alias:
//   import { AuthGuard } from '../../../auth/guards/auth.guard';
//
//   // Con alias:
//   import { AuthGuard } from '@app/auth/guards/auth.guard';
//
// El problema: Jest NO lee tsconfig.json automáticamente.
// Si no le dices cómo resolver esos aliases, fallará con:
//   "Cannot find module '@app/auth/guards/auth.guard'"
//
// Solución: leer tsconfig.json y pasar los paths a Jest.

// `ts.readConfigFile` → lee y parsea el tsconfig.json.
// Devuelve `{ config: { compilerOptions: { paths: {...} } } }`.
const { config: tsconfig } = ts.readConfigFile(
  './tsconfig.json',
  ts.sys.readFile,  // función de lectura de archivos de TypeScript
);

// Extraer `paths` o usar `{}` si no existen.
// `??` (nullish coalescing) → si es null/undefined, usa objeto vacío.
const paths = tsconfig?.compilerOptions?.paths ?? {};

// ============================================================
// CONFIGURACIÓN DE JEST
// ============================================================
const config: Config = {

  // ------------------------------------------------------------
  // moduleFileExtensions: extensiones de archivos que Jest
  // considera "módulos" (pueden ser importados).
  // ------------------------------------------------------------
  // Si haces `import { X } from './app'`, Jest buscará:
  //   ./app.js → ./app.json → ./app.ts
  // En este orden.
  moduleFileExtensions: ['js', 'json', 'ts'],

  // ------------------------------------------------------------
  // rootDir: la carpeta "raíz" desde donde Jest busca tests.
  // ------------------------------------------------------------
  // '.' = la carpeta donde está este archivo (raíz del proyecto).
  // Todos los paths relativos en la config se resuelven desde aquí.
  rootDir: '.',

  // ------------------------------------------------------------
  // testRegex: patrón para identificar archivos de test.
  // ------------------------------------------------------------
  // '.*\\.spec\\.ts$' → "cualquier archivo que termine en .spec.ts"
  //
  // Ejemplos que MATCHEAN:
  //   src/app.controller.spec.ts  ✓
  //   src/students/students.service.spec.ts  ✓
  //
  // Ejemplos que NO matchean:
  //   src/app.controller.ts  ✗ (no termina en .spec.ts)
  //   src/app.e2e-spec.ts    ✗ (termina en .e2e-spec.ts, no .spec.ts)
  //
  // ⚠️ Los tests e2e (end-to-end) usan otro patrón
  //    (`.e2e-spec.ts`) y se configuran en un archivo separado
  //    (jest-e2e.json) para no mezclarse con los unitarios.
  testRegex: '.*\\.spec\\.ts$',

  // ------------------------------------------------------------
  // transform: cómo compilar los archivos antes de ejecutarlos.
  // ------------------------------------------------------------
  // Jest natively solo entiende JavaScript.
  // Pero tu código está en TypeScript → hay que compilarlo.
  //
  // 'ts-jest' es el "transformer" que compila TS → JS en memoria
  // (no genera archivos .js en disco, solo en RAM).
  //
  // El regex '^.+\\.(t|j)s$' → "cualquier archivo .ts o .js".
  transform: {
    '^.+\\.(t|j)s$': 'ts-jest',
  },

  // ------------------------------------------------------------
  // moduleNameMapper: resolver "path aliases" de tsconfig.
  // ------------------------------------------------------------
  // Convierte los aliases de tsconfig.json al formato de Jest:
  //
  //   tsconfig:  { "@app/*": ["src/*"] }
  //   Jest:      { "^@app/(.*)$": "<rootDir>/src/$1" }
  //
  // `<rootDir>/` es un placeholder que Jest reemplaza con
  // el valor de `rootDir` (en este caso, '.').
  //
  // Sin esto, `import { X } from '@app/auth'` fallaría en Jest
  // aunque funcione perfecto en la app (porque TypeScript lo
  // resuelve, pero Jest no lee tsconfig por defecto).
  moduleNameMapper: pathsToModuleNameMapper(paths, { prefix: '<rootDir>/' }),

  // ------------------------------------------------------------
  // collectCoverageFrom: qué archivos contar para la cobertura.
  // ------------------------------------------------------------
  // "Cobertura" = porcentaje de líneas de código que los tests
  // "tocan" (ejecutan).
  //
  //   src/**/*.(t|j)s   → todo lo que está en src/
  //   libs/**/*.(t|j)s  → librerías internas del monorepo
  //   apps/**/*.(t|j)s  → apps del monorepo
  //
  // El `**` es "cualquier profundidad de carpetas".
  //
  // ⚠️ Esto NO excluye archivos: dice "mide la cobertura de ESTOS".
  // Si quieres EXCLUIR algo (ej: main.ts, *.module.ts),
  // se usa `coveragePathIgnorePatterns`.
  collectCoverageFrom: [
    'src/**/*.(t|j)s',
    'libs/**/*.(t|j)s',
    'apps/**/*.(t|j)s',
  ],

  // ------------------------------------------------------------
  // coverageDirectory: dónde guardar el reporte de cobertura.
  // ------------------------------------------------------------
  // Al ejecutar `npm run test:cov`, se genera una carpeta
  // `./coverage/` con:
  //   - index.html  → reporte visual (abre en navegador)
  //   - lcov.info   → formato para integraciones CI/CD
  //   - clover.xml  → otro formato de reporte
  coverageDirectory: './coverage',

  // ------------------------------------------------------------
  // testEnvironment: el "entorno" donde se ejecutan los tests.
  // ------------------------------------------------------------
  // 'node' → entorno de Node.js (sin DOM, sin window, sin document).
  //
  // Alternativas:
  //   'jsdom' → simula un navegador (para tests de frontend).
  //
  // En un backend NestJS, 'node' es siempre lo correcto.
  testEnvironment: 'node',
};

// Exportar la configuración.
// Jest la lee automáticamente cuando ejecutas `npm test`.
export default config;   
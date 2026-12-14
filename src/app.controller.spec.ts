// ============================================================
// IMPORTS
// ============================================================

// @nestjs/testing:
//   Test.createTestingModule → crea un "módulo de prueba" que
//   simula el contenedor de NestJS (inyección de dependencias,
//   guards, pipes, etc.) pero SOLO con lo que tú le digas.
//
//   TestingModule → el objeto que devuelve .compile().
//   Es como un AppModule "en miniatura" que puedes inspeccionar
//   y usar para obtener instancias de controllers/services.
import { Test, TestingModule } from '@nestjs/testing';

// AppController: la clase que vamos a probar (SUT = System Under Test).
import { AppController } from './app.controller';

// AppService: dependencia del controller.
// Se incluye en `providers` para que NestJS pueda inyectarlo
// en AppController durante la prueba.
import { AppService } from './app.service';

// ============================================================
// ESTRUCTURA DE JEST
// ============================================================
// Jest usa tres niveles de anidación:
//
//   describe('nombre')   → agrupa pruebas relacionadas.
//                          Es como una "carpeta" de tests.
//                          Puede anidarse (describe dentro de describe).
//
//   beforeEach(fn)       → se ejecuta ANTES de CADA `it`.
//                          Aquí se "prepara" el entorno de prueba.
//
//   it('debe hacer X')   → UNA prueba individual (un "caso de prueba").
//                          Si falla, Jest te dice cuál y por qué.
//
//   expect(value)        → afirma algo sobre un valor.
//   .toBe(x)             → "debe ser exactamente x" (===)
//   .toEqual(x)          → "debe ser igual a x" (=== profundo, para objetos)
//   .toThrow(x)          → "debe lanzar esta excepción"
//   .resolves(x)         → "la promesa debe resolverse con x"
//   .rejects(x)          → "la promesa debe rechazar con x"

describe('AppController', () => {
  // Variable que guardará la instancia del controller
  // una vez que el TestingModule esté listo.
  // Se declara fuera de beforeEach para que todos los `it`
  // puedan acceder a la misma instancia.
  let appController: AppController;

  // ------------------------------------------------------------
  // beforeEach: se ejecuta ANTES de cada `it`.
  // ------------------------------------------------------------
  // ¿Por qué no hacerlo una sola vez (beforeAll)?
  //   Porque cada prueba debe ser INDEPENDIENTE.
  //   Si una prueba modifica el estado, la siguiente debe
  //   empezar "limpia". Crear un TestingModule nuevo en cada
  //   `it` garantiza eso.
  //
  // Costo: es más lento que beforeAll, pero es la práctica
  // recomendada para tests unitarios (son rápidos de todos modos).
  beforeEach(async () => {
    // ------------------------------------------------------------
    // Test.createTestingModule({ ... }).compile()
    // ------------------------------------------------------------
    // Crea un módulo de prueba con:
    //   - controllers: [AppController] → "quiero probar este controller"
    //   - providers:   [AppService]    → "y necesita este service"
    //
    // .compile() → "compila" el módulo:
    //   1. Crea instancias de los providers.
    //   2. Inyecta dependencias (AppService → AppController).
    //   3. Registra los guards, interceptors, pipes (si los hay).
    //   4. Devuelve un TestingModule listo para usar.
    //
    // ⚠️ Si AppController dependiera de PrismaService,
    //    tendrías que agregarlo aquí:
    //      providers: [AppService, PrismaService]
    //    O mejor, usar un MOCK:
    //      providers: [
    //        AppService,
    //        { provide: PrismaService, useValue: { user: { findUnique: jest.fn() } } }
    //      ]
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [AppService],
    }).compile();

    // app.get<T>(Token) → obtiene la instancia de la clase
    // que NestJS ya creó e inyectó.
    // Es como decir: "dame el AppController que ya tienes armado".
    appController = app.get<AppController>(AppController);
  });

  // ------------------------------------------------------------
  // describe('root') → sub-grupo de pruebas para el método
  //                    `getHello()` (la ruta GET /).
  // ------------------------------------------------------------
  // Puedes tener varios `describe` anidados, uno por método
  // del controller:
  //   describe('root')       → getHello()
  //   describe('create')     → create()
  //   describe('suspend')    → suspendStudent()
  describe('root', () => {

    // ------------------------------------------------------------
    // it('should return "Hello World!"')
    // ------------------------------------------------------------
    // Una prueba individual. El texto es descriptivo:
    // "debe retornar 'Hello World!'"
    //
    // Si falla, Jest mostrará:
    //   ✕ AppController root should return "Hello World!"
    //     Expected: "Hello World!"
    //     Received: "Hola Mundo!"
    it('should return "Hello World!"', () => {
      // `expect(value)` → empieza una aserción.
      //
      // `appController.getHello()` → llama al método directamente
      // (no hace una petición HTTP). Es un TEST UNITARIO:
      // prueba la lógica aislada, sin servidor, sin red.
      //
      // `.toBe('Hello World!')` → verifica que el retorno
      // sea EXACTAMENTE esa string (===).
      //
      // Si el método devolviera un objeto, usarías:
      //   .toEqual({ key: 'value' })  → comparación profunda
      expect(appController.getHello()).toBe('Hello World!');
    });
  });
});   
// ============================================================
// IMPORTS
// ============================================================

// @nestjs/common:
//   ValidationPipe → pipe global que valida TODOS los DTOs de la API.
//   BadRequestException → 400: "los datos que enviaste son inválidos".
//   Logger → logger de NestJS (escribe a consola con timestamp y nivel).
import {
  ValidationPipe,
  BadRequestException,
  Logger,
} from '@nestjs/common';

// @nestjs/config:
//   ConfigService → acceso a las variables de entorno (.env).
//   Se inyectó como global en AppModule (isGlobal: true),
//   así que aquí se obtiene directamente del contenedor.
import { ConfigService } from '@nestjs/config';

// @nestjs/core:
//   NestFactory → "fábrica" que crea la aplicación NestJS.
//   Es el punto de partida: sin esto, no hay app.
import { NestFactory } from '@nestjs/core';

// @nestjs/swagger:
//   DocumentBuilder → "constructor" de la documentación (título, versión, auth).
//   SwaggerModule   → genera el documento y lo sirve en una ruta HTTP.
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

// Tipos de Express (NestJS usa Express por debajo).
// Se usan solo para tipar el middleware manual.
import type { Request, Response, NextFunction } from 'express';

// AppModule: el módulo raíz (donde se importan todos los módulos).
// NestFactory.create(AppModule) → "arranca todo lo que hay ahí".
import { AppModule } from './app.module';

// ============================================================
// BOOTSTRAP: punto de entrada de la aplicación
// ============================================================
// Este archivo (main.ts) es lo equivalente a `public/index.php`
// en Laravel o `app.js` en Express puro.
//
// Su trabajo:
//   1. Crear la aplicación NestJS.
//   2. Configurar middleware, pipes, Swagger.
//   3. Validar el puerto.
//   4. Escuchar peticiones HTTP.
//
// ⚠️ No es un módulo: es el "arrancador". Solo se ejecuta UNA vez
//    cuando el proceso inicia (node dist/main.js).
async function bootstrap() {

  // ------------------------------------------------------------
  // 1. CREAR LA APLICACIÓN
  // ------------------------------------------------------------
  // NestFactory.create(AppModule) hace:
  //   a. Lee el @Module de AppModule.
  //   b. Resuelve el grafo de dependencias (todos los imports).
  //   c. Crea instancias de todos los providers (services).
  //   d. Registra todas las rutas de todos los controllers.
  //   e. Devuelve un objeto `app` (es un Express app "envuelto").
  //
  // `app` es en realidad un `INestApplication`, que extiende
  // el Express application. Por eso puedes usar `app.use()`,
  // `app.listen()`, etc.
  const app = await NestFactory.create(AppModule);

  // Obtener ConfigService del contenedor de dependencias.
  // Ya está instanciado (lo creó NestFactory al compilar AppModule).
  // Lo usamos para leer PORT (y otras variables si hiciera falta).
  const configService = app.get(ConfigService);

  // Logger dedicado para diagnósticos del webhook.
  // El nombre 'WebhookDiagnostics' aparece en cada línea de log:
  //   [WebhookDiagnostics] INBOUND method=POST path=/webhooks/mockpay
  const logger = new Logger('WebhookDiagnostics');

  // ------------------------------------------------------------
  // 2. MIDDLEWARE DE DIAGNÓSTICO (solo para /webhooks/mockpay)
  // ------------------------------------------------------------
  // ¿Qué es un middleware?
  //   Es una función que se ejecuta ANTES del controller.
  //   Recibe (req, res, next):
  //     req  → la petición del cliente
  //     res  → la respuesta que se enviará
  //     next → "sigue al siguiente middleware/controller"
  //
  // ¿Para qué sirve este?
  //   El webhook de MockPay (pasarela de pago) POSTea a
  //   /webhooks/mockpay cuando un pago se completa.
  //   Este middleware LOGUEA la entrada y la respuesta
  //   para depurar problemas de integración (ej: "¿llegó el webhook?").
  //
  // ⚠️ Solo loguea si la ruta es /webhooks/mockpay.
  //    No afecta al resto de la API (llama next() directamente).
  app.use(
    (req: Request, res: Response, next: NextFunction) => {
      if (req.path === '/webhooks/mockpay') {
        // Loguear la petición AL RECIBIRLA:
        //   [WebhookDiagnostics] INBOUND method=POST path=/webhooks/mockpay
        logger.log(
          `INBOUND method=${req.method} path=${req.path}`,
        );

        // `res.on('finish')` → se ejecuta cuando la respuesta
        // se ha enviado COMPLETAMENTE al cliente.
        // Útil para loguear el status code final (200, 500, etc.).
        //
        // Es asíncrono: el log no bloquea la respuesta.
        res.on('finish', () => {
          logger.log(`RESPONSE status=${res.statusCode}`);
        });
      }

      // `next()` → "sigue al siguiente middleware o controller".
      // Si no lo llamas, la petición queda "colgada" (timeout).
      next();
    },
  );

  // ------------------------------------------------------------
  // 3. PIPE GLOBAL DE VALIDACIÓN
  // ------------------------------------------------------------
  // ¿Qué es un Pipe?
  //   Es un "filtro" que se ejecuta entre el controller y
  //   el método. ValidationPipe valida los DTOs (@Body, @Query, @Param).
  //
  // `app.useGlobalPipes(...)` → aplica a TODOS los endpoints.
  // Sin esto, tendrías que poner @UsePipes(ValidationPipe) en
  // cada controller o método.
  //
  // Opciones:
  //   whitelist: true
  //     → Si el cliente envía un campo que NO está en el DTO,
  //       se ELIMINA silenciosamente (no se pasa al service).
  //       Ej: DTO tiene { name, age }, cliente envía { name, age, hacker: true }
  //       → el service recibe { name, age } (hacker se descarta).
  //
  //   forbidNonWhitelisted: false
  //     → Si fuera `true`, enviar un campo extra daría 400.
  //       Con `false`, se ignora (más permisivo, menos fricciones
  //       con frontends que envían campos extra).
  //
  //   transform: true
  //     → Convierte el JSON plano a una INSTANCIA de la clase DTO.
  //       Sin esto, @Body() devolviera un objeto plano ({ name: 'x' }).
  //       Con esto, devuelve `new CreateSubjectDto()` con los
  //       decoradores @Transform ya aplicados.
  //
  //   exceptionFactory: (errors) => { ... }
  //     → Personaliza la respuesta cuando la validación falla.
  //       Por defecto, NestJS devuelve los detalles del error
  //       (qué campo falló, qué regla, etc.).
  //
  //       ⚠️ AQUÍ SE "ESCONDE" el detalle al cliente:
  //         - Al LOG: se guarda el detalle completo (para depurar).
  //         - Al CLIENTE: se devuelve un mensaje genérico.
  //
  //       ¿Por qué? Seguridad: no quieres que un atacante sepa
  //       exactamente qué campos validas (podría intentar
  //       inyección o enumeración).
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: false,
      transform: true,
      exceptionFactory: (errors) => {
        // `errors` es un array de ValidationError:
        //   [{
        //     property: 'email',
        //     constraints: { isEmail: 'email must be an email' },
        //     children: []
        //   }, ...]

        // Construir un resumen "seguro" para el log:
        //   Solo el nombre del campo y las reglas que fallaron.
        //   NO incluye el valor enviado (privacidad).
        const details = errors.map((error) => ({
          property: error.property,
          constraints: Object.keys(error.constraints ?? {}),
          // `children` → errores anidados (ej: en un array de objetos).
          // `?.` → si no hay children, no explota.
          children: error.children?.map((child) => ({
            property: child.property,
            constraints: Object.keys(child.constraints ?? {}),
          })),
        }));

        // Loguear el detalle completo (solo en consola/servidor).
        // Ej:
        //   [ERROR] VALIDATION_FAILED [{"property":"email","constraints":["isEmail"]}]
        logger.error(
          `VALIDATION_FAILED ${JSON.stringify(details)}`,
        );

        // Devolver al cliente un mensaje GENÉRICO (sin detalles).
        // El cliente solo sabe que "algo está mal", no qué.
        return new BadRequestException({
          statusCode: 400,
          message: 'Error de validación en la solicitud.',
          error: 'Bad Request',
        });
      },
    }),
  );

  // ------------------------------------------------------------
  // 4. CONFIGURACIÓN DE SWAGGER (documentación interactiva)
  // ------------------------------------------------------------
  // Swagger UI es la "página de documentación" de la API.
  // Permite explorar y probar endpoints desde el navegador.
  //
  // Ruta: http://localhost:3000/api/docs
  //
  // DocumentBuilder → "metadatos" de la documentación:
  //   .setTitle()    → nombre que aparece en el encabezado
  //   .setDescription() → descripción breve
  //   .setVersion()  → versión (informativa)
  //   .addBearerAuth() → agrega el "lock" de autenticación
  //                      (botón "Authorize" para pegar el token JWT)
  const swaggerConfig = new DocumentBuilder()
    .setTitle('SGAF API')
    .setDescription(
      'API del Sistema de Gestión Académica y Financiera.',
    )
    .setVersion('1.0')
    .addBearerAuth()
    .build();

  // SwaggerModule.createDocument → genera el "OpenAPI document"
  //   (un JSON con toda la info: rutas, parámetros, schemas, etc.).
  //   Escanea todos los @ApiProperty, @ApiOperation, @ApiResponse
  //   de los controllers y DTOs.
  const document = SwaggerModule.createDocument(
    app,
    swaggerConfig,
  );

  // SwaggerModule.setup → sirve el HTML de Swagger UI
  //   en la ruta /api/docs.
  //
  // ⚠️ En producción, lo normal es DESACTIVAR Swagger
  //    (o protegerlo con un guard) para no exponer la API.
  //    En desarrollo, es una herramienta invaluable.
  SwaggerModule.setup('api/docs', app, document);

  // ------------------------------------------------------------
  // 5. VALIDAR EL PUERTO
  // ------------------------------------------------------------
  // Leer PORT desde .env (o default 3000).
  // `??` (nullish coalescing) → si es null/undefined, usa 3000.
  const port = Number(configService.get('PORT') ?? 3000);

  // Validar que sea un número entero entre 1 y 65535
  // (rango válido de puertos TCP).
  //
  // ¿Por qué?
  //   Si .env tiene PORT=abc → Number('abc') = NaN.
  //   Si PORT=0 o PORT=99999 → puerto inválido.
  //   Mejor fallar AHORA (con un mensaje claro) que en app.listen()
  //   (que daría un error confuso de Express).
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('La variable PORT no tiene un valor válido.');
  }

  // ------------------------------------------------------------
  // 6. ESCUCHAR PETICIONES
  // ------------------------------------------------------------
  // `app.listen(port)` → arranca el servidor HTTP.
  // Desde este momento, la API responde en:
  //   http://localhost:3000/
  //   http://localhost:3000/api/docs
  //   http://localhost:3000/students
  //   etc.
  //
  // Es asíncrono: resuelve cuando el servidor está listo.
  // Si el puerto ya está en uso → lanza error (EADDRINUSE).
  await app.listen(port);
}

// Ejecutar bootstrap() INMEDIATAMENTE al importar este archivo.
// `node dist/main.js` → ejecuta bootstrap() → arranca la API.
//
// ⚠️ No se hace `bootstrap().catch(...)` porque si falla,
//    el proceso muere (Node.js termina) y el orquestador
//    (Docker, PM2, K8s) lo reinicia.
bootstrap();   
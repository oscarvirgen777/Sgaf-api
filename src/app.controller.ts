// ============================================================
// IMPORTS
// ============================================================

// Decoradores base de NestJS:
//   Controller → marca esta clase como "controlador" (gestiona rutas HTTP).
//   Get        → asocia el método a peticiones GET.
import { Controller, Get } from '@nestjs/common';

// AppService: la "lógica" detrás del controller.
// Aquí solo está `getHello()` (boilerplate de NestJS),
// pero es el patrón que se repite en todo el proyecto:
//   Controller → recibe la petición → delega al Service.
import { AppService } from './app.service';

// ============================================================
// CONTROLADOR
// ============================================================

// @Controller() → sin argumento = ruta base "/" (raíz).
//
// ⚠️ Diferencia con los otros controllers:
//   @Controller()          → GET /           (raíz)
//   @Controller('students')→ GET /students   (con prefijo)
//   @Controller('users')   → GET /users
//
// Este es el "controller de bienvenida": cuando abres la API
// en el navegador (http://localhost:3000/), responde aquí.
//
// En producción, muchos equipos lo eliminan o lo usan como
// "health check" (verificar que el servidor está vivo).
@Controller()
export class AppController {

  // Inyección de dependencias:
  //   NestJS crea una instancia de AppService y la inyecta aquí.
  //   `private readonly` → inmutable una vez asignada.
  //
  // El controller NO tiene lógica: solo delega al service.
  // Es como un "recepcionista": recibe la llamada y la
  // transfiere al departamento correcto.
  constructor(private readonly appService: AppService) {}

  // ============================================================
  // GET /
  // ============================================================
  // Ruta: GET http://localhost:3000/
  //
  // No tiene guards, no tiene roles, no tiene DTO.
  // Es un endpoint PÚBLICO y SIN parámetros.
  //
  // Respuesta: "Hello World!" (string plano, no JSON).
  //
  // ¿Para qué sirve?
  //   1. Verificar que el servidor arrancó correctamente.
  //   2. "Hello world" del proyecto (boilerplate de `nest new`).
  //   3. A veces se usa como health check básico.
  //
  // En una API real, lo normal es reemplazarlo con:
  //   @Get('health')
  //   health() { return { status: 'ok', uptime: process.uptime() }; }
  //
  // Y proteger la raíz con un 404 o redirección a /docs (Swagger).
  @Get()
  getHello() {
    // Delegar al service. El controller no sabe QUÉ devuelve
    // el service: solo lo reenvía.
    // Esto mantiene la separación de responsabilidades:
    //   - Controller: "¿cómo se llama?" (ruta, método HTTP)
    //   - Service:    "¿qué se hace?" (lógica, datos)
    return this.appService.getHello();
  }
}   
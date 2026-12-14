// ============================================================
// IMPORTS
// ============================================================

// Decoradores base de NestJS para definir rutas y proteger endpoints.
import {
  Body,       // Extrae el cuerpo JSON de la petición
  Controller, // Marca esta clase como controlador (gestiona rutas HTTP)
  Get,        // Método responde a peticiones GET
  Param,      // Extrae un parámetro de la URL (ej: /subjects/:id)
  Post,       // Método responde a peticiones POST
  UseGuards,  // Aplica guards (filtros de acceso) antes de ejecutar el método
} from '@nestjs/common';

// Decoradores de Swagger para documentación automática.
import {
  ApiBearerAuth,   // Indica en Swagger que se requiere token JWT
  ApiOperation,    // Describe el endpoint (resumen + detalle)
  ApiResponse,     // Documenta qué códigos HTTP puede devolver
  ApiTags,         // Agrupa endpoints en una sección en Swagger
} from '@nestjs/swagger';

// Guards: "porteros" que se ejecutan ANTES del método.
// Si un guard rechaza la petición, el método NUNCA se ejecuta.
import { JwtAuthGuard } from '../auth/guards/jwt-auth/jwt-auth.guard';  // Verifica token JWT válido
import { RolesGuard } from '../auth/guards/roles/roles.guard';          // Verifica rol del usuario
import { Roles } from '../auth/decorators/roles.decorator';             // Declara qué roles pueden acceder

// Service: contiene la lógica de negocio (acceso a BD, reglas).
// El Controller NO tiene lógica, solo delega al Service.
import { SubjectsService } from './subjects.service';

// DTO: define la estructura y validación de los datos de entrada.
// Si el cliente envía datos mal formados, NestJS rechaza la petición (400).
import { CreateSubjectDto } from './dto/create-subject.dto';

// ============================================================
// CONTROLADOR
// ============================================================

// @ApiTags('Materias') → Agrupa todos los endpoints bajo la
//   pestaña "Materias" en Swagger UI.

// @ApiBearerAuth() → A NIVEL DE CLASE: le dice a Swagger que
//   TODOS los endpoints de este controlador requieren un token JWT.
//   Es más limpio que repetirlo en cada método.

// @UseGuards(JwtAuthGuard, RolesGuard) → A NIVEL DE CLASE:
//   TODOS los métodos de este controlador pasan por ambos guards.
//   1. JwtAuthGuard → "¿Tienes token válido?" → 401 si no.
//   2. RolesGuard   → "¿Tu rol está permitido?" → 403 si no.
//
// ⚠️ El orden importa: primero autenticar (¿quién eres?),
//    luego autorizar (¿puedes hacer esto?).
//
// @Controller('subjects') → Ruta base: /subjects/...
@ApiTags('Materias')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('subjects')
export class SubjectsController {

  // Inyección de dependencias: NestJS crea una instancia de
  // SubjectsService y la inyecta aquí automáticamente.
  constructor(private readonly subjectsService: SubjectsService) {}

  // ============================================================
  // POST /subjects
  // ============================================================
  // Crear una nueva materia.
  //
  // Solo ADMIN puede crear materias (los demás roles no).
  //
  // @Roles('ADMIN') → El RolesGuard leerá este valor y solo
  //   dejará pasar al usuario si su rol es 'ADMIN'.
  //
  // @Body() extrae el JSON del cuerpo y lo valida contra
  //   CreateSubjectDto (code, name, description, credits,
  //   enrollmentCost, monthlyCost).
  //
  // Respuesta: 201 Created con los datos de la materia.
  @Post()
  @Roles('ADMIN')  // ← Solo administradores
  @ApiOperation({ summary: 'Crear una materia' })
  @ApiResponse({ status: 201, description: 'Materia creada correctamente.' })
  create(@Body() dto: CreateSubjectDto) {
    // El service se encarga de insertar en la BD.
    return this.subjectsService.create(dto);
  }

  // ============================================================
  // GET /subjects
  // ============================================================
  // Consultar el catálogo completo de materias.
  //
  // @Roles('ADMIN', 'RECEPTIONIST', 'TEACHER', 'STUDENT')
  //   → Todos los roles pueden ver el catálogo.
  //   Es decir: cualquier usuario autenticado puede acceder.
  //
  // No recibe parámetros: devuelve todas las materias.
  //
  // Respuesta: 200 OK con la lista de materias.
  @Get()
  @Roles('ADMIN', 'RECEPTIONIST', 'TEACHER', 'STUDENT')  // Todos los roles
  @ApiOperation({ summary: 'Consultar catálogo de materias' })
  findAll() {
    return this.subjectsService.findAll();
  }

  // ============================================================
  // GET /subjects/:id
  // ============================================================
  // Consultar UNA materia específica por su ID.
  //
  // :id es un parámetro de la URL (una "variable" en la ruta).
  // Ejemplo de petición: GET /subjects/abc-123-def
  //
  // @Param('id') extrae el valor de :id en la URL.
  // Es un string; el service lo usa para buscar en la BD.
  //
  // Si no existe → el service lanzará NotFoundException (404).
  //
  // Mismos roles que findAll: cualquier usuario autenticado.
  @Get(':id')
  @Roles('ADMIN', 'RECEPTIONIST', 'TEACHER', 'STUDENT')
  @ApiOperation({ summary: 'Consultar una materia por ID' })
  findOne(@Param('id') id: string) {
    return this.subjectsService.findOne(id);
  }
}   
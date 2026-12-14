// ============================================================
// IMPORTS
// ============================================================

// Decoradores y utilidades base de NestJS para definir rutas,
// leer parámetros y proteger endpoints.
import {
  Body,       // Extrae el cuerpo JSON de la petición (POST/PUT)
  Controller, // Marca esta clase como controlador (gestiona rutas HTTP)
  Get,        // Define que el método responde a peticiones GET
  Param,      // Extrae un parámetro de la URL (ej: /students/:id/approve)
  Post,       // Define que el método responde a peticiones POST
  Query,      // Extrae parámetros de la query string (ej: ?page=1&search=x)
  UseGuards,  // Aplica "guards" (filtros de acceso) antes de ejecutar el método
} from '@nestjs/common';

// Decoradores de Swagger (documentación automática de la API).
// Con estos, NestJS genera la página /docs con todos los endpoints.
import {
  ApiBearerAuth,   // Indica en Swagger que este endpoint requiere un token JWT
  ApiOperation,    // Describe el endpoint (resumen + detalle) para la documentación
  ApiResponse,     // Documenta qué códigos HTTP puede devolver el endpoint
  ApiTags,         // Agrupa los endpoints en una sección en Swagger
} from '@nestjs/swagger';

// Guards: son "porteros" que se ejecutan ANTES del método.
// Si un guard rechaza la petición, el método NUNCA se ejecuta.
import { JwtAuthGuard } from '../auth/guards/jwt-auth/jwt-auth.guard';  // Verifica que el token JWT sea válido
import { RolesGuard } from '../auth/guards/roles/roles.guard';          // Verifica que el usuario tenga el rol permitido
import { Roles } from '../auth/decorators/roles.decorator';             // Decorador que declara qué roles pueden acceder

// DTOs (Data Transfer Objects): clases que definen la ESTRUCTURA
// y VALIDACIÓN de los datos que entran por la API.
// Si el cliente envía datos mal formados, NestJS rechaza la petición.
import { QueryStudentsDto } from './dto/query-students.dto';       // Filtros, búsqueda y paginación para GET /students
import { RegisterStudentDto } from './dto/register-student.dto';   // Datos para registrar un nuevo estudiante

// El Service contiene la lógica de negocio (acceso a BD, reglas, etc.).
// El Controller NO debe tener lógica, solo delegar al Service.
import { StudentsService } from './students.service';

// ============================================================
// CONTROLADOR
// ============================================================

// @ApiTags('Estudiantes') → Agrupa todos los endpoints de este
//   controlador bajo la pestaña "Estudiantes" en Swagger UI.

// @Controller('students') → Define la ruta BASE.
//   Todos los métodos de esta clase vivirán bajo /students/...
//   Ej: @Post('register') → POST /students/register

@Controller('students')
@ApiTags('Estudiantes')
export class StudentsController {

  // Inyección de dependencias: NestJS crea una instancia de
  // StudentsService y la "inyecta" aquí automáticamente.
  // `private readonly` la hace inmutable una vez asignada.
  constructor(
    private readonly studentsService: StudentsService,
  ) {}

  // ============================================================
  // POST /students/register
  // ============================================================
  // Endpoint PÚBLICO (no requiere token).
  // Cualquier persona puede registrar un estudiante.
  //
  // Flujo:
  //   1. El cliente envía un JSON con los datos del estudiante.
  //   2. NestJS valida el JSON contra RegisterStudentDto.
  //   3. Se crea la cuenta en estado "pendiente de aprobación".
  //   4. Se genera automáticamente la "obligación de inscripción"
  //      (el pago que el estudiante debe hacer para activarse).
  //
  // Respuestas posibles:
  //   201 → Creado correctamente (pendiente de aprobación).
  //   409 → Conflict: ya existe un registro con ese correo.
  @Post('register')
  @ApiOperation({
    summary: 'Registrar un estudiante',
    description:
      'Crea una cuenta pendiente de aprobación y genera su obligación de inscripción.',
  })
  @ApiResponse({
    status: 201,
    description: 'Registro creado. La cuenta queda pendiente de aprobación.',
  })
  @ApiResponse({
    status: 409,
    description: 'Ya existe una cuenta con ese correo.',
  })
  register(@Body() dto: RegisterStudentDto) {
    // @Body() extrae el JSON del cuerpo de la petición
    // y lo valida contra la clase RegisterStudentDto.
    return this.studentsService.register(dto);
  }

  // ============================================================
  // GET /students
  // ============================================================
  // Endpoint PROTEGIDO (requiere autenticación + rol).
  //
  // ¿Qué hacen los guards y en qué orden?
  //   1. JwtAuthGuard → "¿Tienes un token JWT válido?"
  //      Si NO → devuelve 401 (Unauthorized) y detiene la petición.
  //      Si SÍ → adjunta la información del usuario a la petición.
  //   2. RolesGuard → "¿Tu rol está en la lista permitida?"
  //      Lee los roles que @Roles() declaró y los compara
  //      con el rol del usuario (ya adjuntado por el guard anterior).
  //      Si NO → devuelve 403 (Forbidden).
  //
  // ⚠️ EL ORDEN IMPORTA: JwtAuthGuard SIEMPRE va primero,
  //    porque RolesGuard necesita saber QUIÉN es el usuario,
  //    y eso solo lo sabe después de que JwtAuthGuard lo adjunta.
  //
  // @Roles('ADMIN', 'RECEPTIONIST') → Solo administradores
  //    y recepcionistas pueden ver la lista de estudiantes.
  //
  // @Query() extrae los parámetros de la query string
  // (ej: /students?page=1&limit=10&search=Juan&status=pending)
  // y los valida contra QueryStudentsDto.
  @Get()
  @UseGuards(JwtAuthGuard, RolesGuard)  // Orden: primero autenticar, luego verificar rol
  @Roles('ADMIN', 'RECEPTIONIST')       // Roles permitidos para este endpoint
  @ApiBearerAuth()                       // Muestra en Swagger que se requiere token
  @ApiOperation({
    summary: 'Consultar estudiantes con búsqueda, filtros y paginación',
  })
  @ApiResponse({
    status: 200,
    description: 'Listado de estudiantes.',
  })
  @ApiResponse({
    status: 401,
    description: 'Autenticación requerida.',
  })
  @ApiResponse({
    status: 403,
    description: 'No tienes permisos para consultar estudiantes.',
  })
  findAll(@Query() query: QueryStudentsDto) {
    // `query` contiene los filtros que el cliente envió en la URL.
    // El Service los usa para construir la consulta a la BD.
    return this.studentsService.findAll(query);
  }

  // ============================================================
  // POST /students/:id/approve
  // ============================================================
  // Endpoint PROTEGIDO (mismos guards que el anterior).
  //
  // :id es un PARÁMETRO de la URL (una "variable" en la ruta).
  // Ejemplo de petición: POST /students/abc-123/approve
  //
  // Lógica de negocio (en el Service):
  //   1. Buscar al estudiante por su ID.
  //   2. Verificar que su inscripción tenga un pago APROBADO.
  //   3. Verificar que el pago cubra el importe COMPLETO.
  //   4. Si todo está bien → cambiar el estado a "aprobado".
  //
  // Respuestas posibles:
  //   201 → Estudiante aprobado.
  //   401 → Token inválido o ausente.
  //   403 → El rol del usuario no tiene permiso.
  //   404 → No existe ningún estudiante con ese ID.
  //   409 → No hay pago aprobado, o el pago no cubre el total,
  //         o la cuenta ya fue procesada antes.
  @Post(':id/approve')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN', 'RECEPTIONIST')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Aprobar la cuenta de un estudiante',
    description:
      'Permite aprobar cuentas únicamente cuando la inscripción está pagada y el pago cubre el importe completo.',
  })
  @ApiResponse({
    status: 201,
    description: 'Estudiante aprobado correctamente.',
  })
  @ApiResponse({
    status: 401,
    description: 'Autenticación requerida.',
  })
  @ApiResponse({
    status: 403,
    description: 'No tienes permisos para aprobar estudiantes.',
  })
  @ApiResponse({
    status: 404,
    description: 'Estudiante no encontrado.',
  })
  @ApiResponse({
    status: 409,
    description:
      'La inscripción no tiene un pago aprobado o la cuenta ya fue procesada.',
  })
  approveStudent(@Param('id') id: string) {
    // @Param('id') extrae el valor de :id en la URL.
    // Es un string; el Service se encarga de validarlo como UUID si aplica.
    return this.studentsService.approveStudent(id);
  }
}   
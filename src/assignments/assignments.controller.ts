// Decoradores de NestJS para inyección de parámetros y enrutado HTTP:
// - Body:     extrae el cuerpo JSON de la petición (lo que el cliente envía)
// - Controller: define la ruta base de todos los endpoints de esta clase
// - Get:      método HTTP GET (lectura de datos)
// - Param:    extrae un valor de la URL (ej. en /assignments/abc-123, "abc-123" es el param)
// - Post:     método HTTP POST (creación de datos)
// - Req:      da acceso al objeto "request" completo (aquí se usa para obtener el usuario autenticado)
// - UseGuards: aplica "guards" (porteros) que verifican permisos ANTES de ejecutar el handler
import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
// Decoradores de Swagger para generar documentación interactiva de la API:
// - ApiBearerAuth:  muestra en Swagger que se necesita un token en el header
// - ApiOperation:   describe brevemente qué hace el endpoint
// - ApiResponse:    documenta las respuestas esperadas (código HTTP + descripción)
// - ApiTags:        agrupa los endpoints por sección en la documentación
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

// JwtAuthGuard: verifica que el token JWT en el header sea válido y no haya expirado.
// Si no hay token o es inválido, responde 401 Unauthorized sin llegar al handler.
import { JwtAuthGuard } from '../auth/guards/jwt-auth/jwt-auth.guard';
// RolesGuard: después de que JwtAuthGuard valida el token, este guard comprueba
// que el rol del usuario (ADMIN, TEACHER, etc.) esté en la lista permitida por @Roles.
// Si no tiene permiso, responde 403 Forbidden.
import { RolesGuard } from '../auth/guards/roles/roles.guard';
// @Roles: decorador que declara qué roles pueden acceder al endpoint.
// Se usa en conjunto con RolesGuard (sin el guard, el decorador no hace nada).
import { Roles } from '../auth/decorators/roles.decorator';

// Servicio con toda la lógica de negocio de actividades (crear, entregar, calificar)
import { AssignmentsService } from './assignments.service';
// DTO para crear una actividad (título, instrucciones, fecha límite)
import { CreateAssignmentDto } from './dto/create-assignment.dto';
// DTO para que un estudiante envíe su entrega (texto y/o URL de archivo)
import { SubmitAssignmentDto } from './dto/submit-assignment.dto';
// DTO para que un profesor asigne una calificación numérica (0-100)
import { GradeSubmissionDto } from './dto/grade-submission.dto';

// Agrupa estos endpoints bajo el tag "LMS - Actividades" en la documentación Swagger
@ApiTags('LMS - Actividades')
// Indica a Swagger que todos estos endpoints requieren un token Bearer en el header
// (el guard real es JwtAuthGuard; esto es solo para la documentación)
@ApiBearerAuth()
// Aplica los guards en orden: primero JwtAuthGuard (¿estás autenticado?)
// y luego RolesGuard (¿tienes el rol correcto?). Si alguno falla, no se ejecuta el handler.
@UseGuards(JwtAuthGuard, RolesGuard)
// Ruta base: todos los endpoints de este controlador empiezan con /assignments
@Controller('assignments')
export class AssignmentsController {
  // Inyección de dependencias: NestJS inyecta automáticamente la instancia
  // de AssignmentsService cuando se crea el controlador
  constructor(
    private readonly assignmentsService: AssignmentsService,
  ) {}

  // POST /assignments/group/:groupId
  // Solo accesible por TEACHER (profesores)
  // Un profesor publica una nueva actividad en uno de sus grupos
  @Post('group/:groupId')
  @Roles('TEACHER')
  @ApiOperation({ summary: 'Publicar una actividad en un grupo propio' })
  create(
    // Extrae el ID del grupo de la URL (ej. /assignments/group/abc-123 → "abc-123")
    @Param('groupId') groupId: string,
    // Obtiene el usuario autenticado desde el request (lo puso JwtAuthGuard tras validar el token).
    // El tipo { user: { id: string } } es una simplificación; el objeto real tiene más campos
    // (email, role, etc.) pero aquí solo se necesita el ID.
    @Req() request: { user: { id: string } },
    // El body JSON se valida automáticamente contra CreateAssignmentDto
    // (gracias al ValidationPipe global de la app)
    @Body() dto: CreateAssignmentDto,
  ) {
    // Pasa el ID del profesor (para verificar que el grupo sea suyo),
    // el ID del grupo y los datos de la actividad
    return this.assignmentsService.create(
      request.user.id,
      groupId,
      dto,
    );
  }

  // GET /assignments/my-submissions
  // Solo accesible por STUDENT (estudiantes)
  // Nota: esta ruta va ANTES que /group/:groupId en el código para evitar
  // que NestJS interprete "my-submissions" como un :groupId
  @Get('my-submissions')
  @Roles('STUDENT')
  @ApiOperation({
    summary: 'Consultar mis entregas y calificaciones',
  })
  @ApiResponse({
    status: 200,
    description: 'Entregas del estudiante autenticado.',
  })
  findMySubmissions(
    // Obtiene el ID del estudiante autenticado (no necesita parámetros en la URL)
    @Req() request: { user: { id: string } },
  ) {
    return this.assignmentsService.findMySubmissions(
      request.user.id,
    );
  }

  // GET /assignments/group/:groupId
  // Accesible por TEACHER (para ver entregas de sus estudiantes)
  // y por STUDENT (para ver las actividades de su grupo)
  @Get('group/:groupId')
  @Roles('TEACHER', 'STUDENT')
  @ApiOperation({ summary: 'Consultar actividades de un grupo' })
  findByGroup(
    @Param('groupId') groupId: string,
    // El ID del usuario se pasa al servicio para que ajuste la respuesta
    // según el rol (un profesor ve las entregas, un estudiante solo ve las actividades)
    @Req() request: { user: { id: string } },
  ) {
    return this.assignmentsService.findByGroup(
      groupId,
      request.user.id,
    );
  }

  // POST /assignments/:id/submit
  // Solo accesible por STUDENT
  // El estudiante envía su entrega (texto, archivo o ambos) para una actividad
  @Post(':id/submit')
  @Roles('STUDENT')
  @ApiOperation({ summary: 'Entregar una actividad' })
  @ApiResponse({ status: 201, description: 'Actividad entregada.' })
  submit(
    // ID de la actividad a la que se está entregando
    @Param('id') id: string,
    // ID del estudiante autenticado (para vincular la entrega a su perfil)
    @Req() request: { user: { id: string } },
    // Body con el contenido y/o URL del archivo (ambos opcionales en el DTO)
    @Body() dto: SubmitAssignmentDto,
  ) {
    return this.assignmentsService.submit(
      request.user.id,
      id,
      dto,
    );
  }

  // POST /assignments/submissions/:id/grade
  // Solo accesible por TEACHER
  // El profesor califica una entrega específica con un número de 0 a 100
  @Post('submissions/:id/grade')
  @Roles('TEACHER')
  @ApiOperation({ summary: 'Calificar una entrega' })
  grade(
    // ID de la entrega (submission) que se va a calificar
    @Param('id') id: string,
    // ID del profesor (para verificar que es él quien imparte el grupo)
    @Req() request: { user: { id: string } },
    // Body con la calificación numérica (0-100, hasta 2 decimales)
    @Body() dto: GradeSubmissionDto,
  ) {
    return this.assignmentsService.grade(
      request.user.id,
      id,
      dto,
    );
  }
}   
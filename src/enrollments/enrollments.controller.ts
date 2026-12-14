// Decoradores de NestJS para inyección de parámetros y enrutado HTTP:
// - Controller: define la ruta base de todos los endpoints de esta clase
// - Get:        método HTTP GET (lectura de datos)
// - Param:      extrae un valor de la URL (ej. /enrollments/abc-123 → "abc-123")
// - Post:       método HTTP POST (creación de datos)
// - Req:        da acceso al objeto "request" (aquí se usa para obtener request.user)
// - UseGuards:  aplica guards de autenticación/autorización
import {
  Controller,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
// Decoradores de Swagger para documentación automática:
// - ApiBearerAuth:  indica que se requiere token Bearer (documentación)
// - ApiOperation:   describe brevemente qué hace el endpoint
// - ApiResponse:    documenta las respuestas esperadas (código HTTP + descripción)
// - ApiTags:        agrupa los endpoints por sección en la documentación
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

// Guard de autenticación: valida el JWT y asigna request.user
import { JwtAuthGuard } from '../auth/guards/jwt-auth/jwt-auth.guard';
// Guard de autorización: verifica que el rol esté en la lista de @Roles
import { RolesGuard } from '../auth/guards/roles/roles.guard';
// Decorador @Roles: declara qué roles pueden acceder
import { Roles } from '../auth/decorators/roles.decorator';

// Servicio con la lógica de negocio de inscripciones
import { EnrollmentsService } from './enrollments.service';

// Interface local que describe la estructura mínima de request.user
// que este controlador necesita. Solo se incluyen id y role porque
// son los únicos campos que se pasan al servicio.
//
// Nota: el objeto real de request.user (asignado por JwtStrategy.validate())
// también tiene email y status, pero aquí no se necesitan.
interface AuthenticatedRequest {
  user: {
    id: string;    // ID del usuario autenticado
    role: string;  // Rol actual (en este caso siempre será 'STUDENT' por @Roles)
  };
}

// Agrupa estos endpoints bajo el tag "Inscripciones" en Swagger
@ApiTags('Inscripciones')
// Documenta que se requiere token Bearer en todos los endpoints
@ApiBearerAuth()
// Aplica ambos guards a nivel de CLASE:
// - JwtAuthGuard: valida el token (401 si no hay o es inválido)
// - RolesGuard:   verifica el rol (403 si no es el permitido)
//
// Al aplicarse a nivel de clase, todos los endpoints de este controlador
// heredan esta protección sin necesidad de repetirla en cada método.
@UseGuards(JwtAuthGuard, RolesGuard)
// @Roles a nivel de CLASE: todos los endpoints de este controlador
// solo son accesibles por el rol STUDENT.
//
// Esto tiene sentido: inscribirse y consultar inscripciones son
// acciones que solo un estudiante puede realizar. Un ADMIN o
// RECEPTIONIST no se inscribe a grupos (lo hacen a través de
// otros endpoints con sus propios permisos).
//
// Si algún endpoint dentro de esta clase necesitara un rol diferente,
// se podría anotar @Roles en ese método específico, lo que "sobrescribiría"
// el @Roles de la clase (el Reflector usa getAllAndOverride con prioridad
// al método).
@Roles('STUDENT')
// Ruta base: /enrollments
@Controller('enrollments')
export class EnrollmentsController {
  // Inyección del servicio de inscripciones
  constructor(
    private readonly enrollmentsService: EnrollmentsService,
  ) {}

  // POST /enrollments/:groupId
  //
  // El estudiante autenticado se inscribe en el grupo indicado por :groupId.
  // No se envía body: el estudiante siempre es el del token (request.user.id),
  // no se puede inscribir a otro.
  //
  // Posibles respuestas:
  // - 201: inscripción creada correctamente
  // - 403: cuenta inactiva/suspendida, sin perfil de estudiante, o el grupo
  //        no está disponible para este estudiante
  // - 409: conflicto de negocio (cupo lleno, excedería créditos máximos,
  //        ya está inscrito, o hay cruce de horarios con otro grupo)
  @Post(':groupId')
  @ApiOperation({
    summary: 'Inscribir al estudiante autenticado en un grupo',
  })
  @ApiResponse({
    status: 201,
    description: 'Inscripción realizada correctamente.',
  })
  @ApiResponse({
    status: 403,
    description: 'Cuenta inactiva, suspendida o sin perfil de estudiante.',
  })
  @ApiResponse({
    status: 409,
    description: 'Cupo, créditos, duplicidad o cruce de horarios.',
  })
  create(
    // ID del grupo al que el estudiante quiere inscribirse
    @Param('groupId') groupId: string,
    // Usuario autenticado (el estudiante que se inscribe)
    @Req() request: AuthenticatedRequest,
  ) {
    // El servicio recibe el ID del estudiante y el ID del grupo.
    // Internamente verificará: perfil activo, cupo, créditos,
    // duplicidad y cruces de horario.
    return this.enrollmentsService.create(
      request.user.id,
      groupId,
    );
  }

  // GET /enrollments/me
  //
  // Lista todas las inscripciones del estudiante autenticado.
  // La ruta "/me" es una convención REST para "los recursos del
  // usuario autenticado" (similar a /assignments/my-submissions).
  //
  // Nota: esta ruta va ANTES que cualquier ruta con :param en el código
  // para evitar que NestJS interprete "me" como un parámetro de URL
  // (aunque en este caso no hay otro GET con :param, es buena práctica).
  @Get('me')
  @ApiOperation({
    summary: 'Consultar mis inscripciones',
  })
  findMyEnrollments(
    // El ID del estudiante se extrae del token, no de la URL
    @Req() request: AuthenticatedRequest,
  ) {
    return this.enrollmentsService.findMyEnrollments(
      request.user.id,
    );
  }
}   
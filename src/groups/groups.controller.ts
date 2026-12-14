// Decoradores de NestJS para inyección de parámetros y enrutado HTTP:
// - Body:      extrae el cuerpo JSON de la petición (validado por el DTO)
// - Controller: define la ruta base de todos los endpoints de esta clase
// - Get:       método HTTP GET (lectura de datos)
// - Param:     extrae un valor de la URL (ej. /groups/abc-123 → "abc-123")
// - Patch:     método HTTP PATCH (actualización parcial de un recurso)
// - Post:      método HTTP POST (creación de datos)
// - Req:       da acceso al objeto "request" (aquí se usa para obtener request.user)
// - UseGuards: aplica guards de autenticación/autorización a nivel de clase
//
// Nota sobre PATCH vs PUT:
// - PUT reemplaza el recurso completo (debes enviar TODOS los campos)
// - PATCH actualiza solo los campos que envías (parcial)
// Aquí se usa PATCH para reasignar el docente porque solo cambia UN campo
// (teacherId), no se modifica el nombre, capacidad, materia, etc.
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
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
// Decorador @Roles: declara qué roles pueden acceder al endpoint
import { Roles } from '../auth/decorators/roles.decorator';

// Servicio con la lógica de negocio de grupos académicos
import { GroupsService } from './groups.service';
// DTO para crear un grupo (name, capacity, subjectId, teacherId, academicPeriodId)
import { CreateGroupDto } from './dto/create-group.dto';
// DTO para reasignar el docente de un grupo (solo teacherId)
import { ReassignGroupTeacherDto } from './dto/reassign-group-teacher.dto';

// Interface local que describe la estructura mínima de request.user
// que este controlador necesita. Se incluyen id y role porque:
// - id: se pasa al servicio para que ajuste la respuesta según el usuario
//       (un TEACHER solo ve sus grupos, un STUDENT solo ve los suyos)
// - role: el servicio lo usa para filtrar qué datos devolver
interface AuthenticatedRequest {
  user: {
    id: string;    // ID del usuario autenticado
    role: string;  // Rol actual (ADMIN, RECEPTIONIST, TEACHER, STUDENT)
  };
}

// Agrupa estos endpoints bajo el tag "Grupos académicos" en Swagger
@ApiTags('Grupos académicos')
// Documenta que se requiere token Bearer en todos los endpoints
@ApiBearerAuth()
// Aplica ambos guards a nivel de CLASE:
// - JwtAuthGuard: valida el token (401 si no hay o es inválido)
// - RolesGuard:   verifica el rol (403 si no es el permitido)
//
// Al aplicarse a nivel de clase, todos los endpoints heredan esta protección.
// Cada método declara su propio @Roles con los roles específicos.
@UseGuards(JwtAuthGuard, RolesGuard)
// Ruta base: /groups
@Controller('groups')
export class GroupsController {
  // Inyección del servicio de grupos
  constructor(private readonly groupsService: GroupsService) {}

  // POST /groups
  //
  // Crea un nuevo grupo académico. Solo accesible por ADMIN.
  //
  // Un grupo es la "instancia" de una materia en un periodo:
  //   Materia: "Matemáticas I" → Grupo: "MAT-101-A" (impartido por Carlos en 2026-2027)
  //
  // El body debe contener (según CreateGroupDto):
  // - name: "MAT-101-A"
  // - capacity: 30
  // - subjectId: ID de la materia
  // - teacherId: ID del docente
  // - academicPeriodId: ID del periodo
  //
  // El servicio verificará que:
  // - La materia, docente y periodo existan
  // - El docente esté activo
  // - No haya otro grupo con el mismo nombre en el mismo periodo
  @Post()
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Crear un grupo académico' })
  @ApiResponse({
    status: 201,
    description: 'Grupo creado correctamente.',
  })
  create(@Body() dto: CreateGroupDto) {
    return this.groupsService.create(dto);
  }

  // PATCH /groups/:id/teacher
  //
  // Reasigna el docente responsable de un grupo existente.
  // Solo accesible por ADMIN.
  //
  // ¿Cuándo se usa?
  // - Un profesor se va de vacaciones y otro lo sustituye
  // - Un profesor renuncia y se redistribuyen sus grupos
  // - Se corrige un error de asignación
  //
  // Se usa PATCH (no PUT) porque solo se modifica UN campo (teacherId),
  // no se reemplaza el grupo completo.
  //
  // El body debe contener (según ReassignGroupTeacherDto):
  // - teacherId: ID del nuevo docente (Teacher.id, no User.id)
  //
  // El servicio verificará que:
  // - El grupo exista
  // - El nuevo docente exista y esté activo
  // - (Opcional) Que no haya cruces de horario con otros grupos del nuevo docente
  @Patch(':id/teacher')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Reasignar docente de un grupo' })
  @ApiResponse({
    status: 200,
    description: 'Docente reasignado correctamente.',
  })
  reassignTeacher(
    // ID del grupo al que se le cambia el docente
    @Param('id') id: string,
    // Body con el ID del nuevo docente
    @Body() dto: ReassignGroupTeacherDto,
  ) {
    // Se pasa dto.teacherId (no el DTO completo) porque el servicio
    // solo necesita el ID, no los metadatos de validación
    return this.groupsService.reassignTeacher(id, dto.teacherId);
  }

  // GET /groups
  //
  // Lista grupos académicos. Accesible por TODOS los roles, pero el
  // servicio filtra la respuesta según el rol del usuario:
  // - ADMIN / RECEPTIONIST: ve TODOS los grupos
  // - TEACHER: solo ve los grupos que imparte (teacherId = su perfil)
  // - STUDENT: solo ve los grupos a los que está inscrito
  //
  // Por eso se pasa req.user.role y req.user.id al servicio:
  // el servicio usa el rol para decidir el filtro y el ID para
  // identificar al usuario específico.
  @Get()
  @Roles('ADMIN', 'RECEPTIONIST', 'TEACHER', 'STUDENT')
  @ApiOperation({ summary: 'Consultar grupos académicos' })
  findAll(@Req() req: AuthenticatedRequest) {
    return this.groupsService.findAll(req.user.role, req.user.id);
  }

  // GET /groups/:id
  //
  // Consulta un grupo específico por su ID. Mismas reglas de acceso
  // que findAll: el servicio verifica que el usuario "pueda ver" ese grupo
  // según su rol.
  //
  // Ejemplos:
  // - Un TEACHER consulta un grupo que NO imparte → 403 Forbidden
  // - Un STUDENT consulta un grupo en el que NO está inscrito → 403 Forbidden
  // - Un ADMIN consulta cualquier grupo → 200 OK
  @Get(':id')
  @Roles('ADMIN', 'RECEPTIONIST', 'TEACHER', 'STUDENT')
  @ApiOperation({ summary: 'Consultar un grupo por ID' })
  findOne(
    // ID del grupo a consultar
    @Param('id') id: string,
    // Usuario autenticado (para verificar permisos y filtrar datos)
    @Req() req: AuthenticatedRequest,
  ) {
    return this.groupsService.findOne(
      id,
      req.user.role,
      req.user.id,
    );
  }
}   
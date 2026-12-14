// Decoradores de NestJS para inyección de parámetros y enrutado HTTP:
// - Body:      extrae el cuerpo JSON de la petición (validado por el DTO)
// - Controller: define la ruta base de todos los endpoints de esta clase
// - Get:       método HTTP GET (lectura de datos)
// - Param:     extrae un valor de la URL (ej. /schedules/group/abc-123 → "abc-123")
// - Post:      método HTTP POST (creación de datos)
// - Req:       da acceso al objeto "request" (aquí se usa para obtener request.user)
// - UseGuards: aplica guards de autenticación/autorización a nivel de clase
import {
  Body,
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
// Decorador @Roles: declara qué roles pueden acceder al endpoint
import { Roles } from '../auth/decorators/roles.decorator';

// Servicio con la lógica de negocio de horarios:
// - Crear horarios (verificando cruces con el grupo y el docente)
// - Listar horarios con filtrado por rol del usuario
// - Consultar horarios de un grupo específico
import { SchedulesService } from './schedules.service';
// DTO para crear un horario (groupId, day, startTime, endTime)
import { CreateScheduleDto } from './dto/create-schedule.dto';

// Interface local que describe la estructura mínima de request.user
// que este controlador necesita. Se incluyen id y role porque:
// - role: el servicio lo usa para filtrar qué horarios devolver
//         (un TEACHER solo ve horarios de sus grupos, un STUDENT solo
//         los de sus inscripciones activas, un ADMIN ve todos)
// - id:   se pasa al servicio para identificar al usuario específico
interface AuthenticatedRequest {
  user: {
    id: string;    // ID del usuario autenticado
    role: string;  // Rol actual (ADMIN, RECEPTIONIST, TEACHER, STUDENT)
  };
}

// Agrupa estos endpoints bajo el tag "Horarios" en Swagger
@ApiTags('Horarios')
// Documenta que se requiere token Bearer en todos los endpoints
@ApiBearerAuth()
// Aplica ambos guards a nivel de CLASE:
// - JwtAuthGuard: valida el token (401 si no hay o es inválido)
// - RolesGuard:   verifica el rol (403 si no es el permitido)
//
// Al aplicarse a nivel de clase, todos los endpoints heredan esta protección.
// Cada método declara su propio @Roles con los roles específicos.
@UseGuards(JwtAuthGuard, RolesGuard)
// Ruta base: /schedules
@Controller('schedules')
export class SchedulesController {
  // Inyección del servicio de horarios
  constructor(
    private readonly schedulesService: SchedulesService,
  ) {}

  // POST /schedules
  //
  // Crea un nuevo horario para un grupo. Solo accesible por ADMIN.
  //
  // El body debe contener (según CreateScheduleDto):
  // - groupId: ID del grupo al que se asigna el horario
  // - day: 'MONDAY' | 'TUESDAY' | ... | 'SUNDAY'
  // - startTime: "08:00" (formato HH:mm)
  // - endTime: "09:30" (formato HH:mm)
  //
  // El servicio verificará que:
  // 1. El grupo exista
  // 2. Que endTime > startTime (el horario no puede terminar antes de empezar)
  // 3. Que no haya solapamiento con otros horarios del MISMO grupo
  //    (ej. no se puede tener lunes 08:00-09:30 Y lunes 09:00-10:30)
  // 4. Que no haya solapamiento con otros grupos del MISMO docente
  //    (el profesor no puede estar en dos lugares a la vez)
  //
  // Nota: un grupo puede tener VARIOS horarios (lunes Y miércoles, etc.).
  // Cada llamada a este endpoint agrega UN horario. Si se necesitan dos días,
  // se llama dos veces con diferentes valores de "day".
  @Post()
  @Roles('ADMIN')
  @ApiOperation({
    summary: 'Crear un horario para un grupo',
  })
  @ApiResponse({
    status: 201,
    description: 'Horario creado correctamente.',
  })
  create(@Body() dto: CreateScheduleDto) {
    return this.schedulesService.create(dto);
  }

  // GET /schedules
  //
  // Lista horarios con filtrado por rol del usuario:
  // - ADMIN / RECEPTIONIST: ve TODOS los horarios de todos los grupos
  // - TEACHER: solo ve horarios de los grupos que imparte
  // - STUDENT: solo ve horarios de los grupos a los que está inscrito
  //
  // Por eso se pasa req.user.role y req.user.id al servicio:
  // el servicio usa el rol para decidir el filtro y el ID para
  // identificar al usuario específico (su perfil de Teacher o Student).
  @Get()
  @Roles('ADMIN', 'RECEPTIONIST', 'TEACHER', 'STUDENT')
  @ApiOperation({
    summary: 'Consultar horarios según el rol del usuario',
  })
  findAll(@Req() req: AuthenticatedRequest) {
    return this.schedulesService.findAll(
      req.user.role,
      req.user.id,
    );
  }

  // GET /schedules/group/:groupId
  //
  // Consulta los horarios de un grupo específico.
  // Accesible por todos los roles, pero el servicio verifica que
  // el usuario "pueda ver" ese grupo:
  // - ADMIN / RECEPTIONIST: puede ver cualquier grupo
  // - TEACHER: solo si es el docente responsable del grupo
  // - STUDENT: solo si tiene inscripción activa en el grupo
  //
  // Útil para el frontend cuando muestra el detalle de un grupo
  // y necesita mostrar su horario (día, hora de inicio, hora de fin).
  @Get('group/:groupId')
  @Roles('ADMIN', 'RECEPTIONIST', 'TEACHER', 'STUDENT')
  @ApiOperation({
    summary: 'Consultar horarios de un grupo',
  })
  findByGroup(
    // ID del grupo cuyos horarios se consultan
    @Param('groupId') groupId: string,
    // Usuario autenticado (para verificar permisos y filtrar datos)
    @Req() req: AuthenticatedRequest,
  ) {
    return this.schedulesService.findByGroup(
      groupId,
      req.user.role,
      req.user.id,
    );
  }
}   
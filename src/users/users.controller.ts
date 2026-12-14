// ============================================================
// IMPORTS
// ============================================================

// Decoradores base de NestJS para definir rutas y proteger endpoints.
import {
  Body,       // Extrae el cuerpo JSON de la petición
  Controller, // Marca esta clase como controlador (gestiona rutas HTTP)
  Param,      // Extrae un parámetro de la URL (ej: /users/:id/suspend)
  Patch,      // Método responde a peticiones PATCH (actualización parcial)
  Post,       // Método responde a peticiones POST (crear recurso)
  UseGuards,  // Aplica guards (filtros de acceso) antes de ejecutar el método
} from '@nestjs/common';

// Decoradores de Swagger para documentación automática.
import {
  ApiBearerAuth,   // Indica en Swagger que se requiere token JWT
  ApiOperation,    // Describe el endpoint (resumen + detalle)
  ApiTags,         // Agrupa endpoints en una sección en Swagger
} from '@nestjs/swagger';

// Guards: "porteros" que se ejecutan ANTES del método.
// Si un guard rechaza la petición, el método NUNCA se ejecuta.
import { JwtAuthGuard } from '../auth/guards/jwt-auth/jwt-auth.guard';  // Verifica token JWT válido
import { RolesGuard } from '../auth/guards/roles/roles.guard';          // Verifica rol del usuario
import { Roles } from '../auth/decorators/roles.decorator';             // Declara qué roles pueden acceder

// DTOs: definen la estructura y validación de los datos de entrada.
import { CreateUserDto } from './dto/create-user.dto';        // Para crear personal (ADMIN, RECEPTIONIST, TEACHER)
import { SuspendUserDto } from './dto/suspend-user.dto';      // Para suspender (solo contiene `reason`)
import { UsersService } from './users.service';               // Lógica de negocio

// ============================================================
// CONTROLADOR
// ============================================================

// @ApiTags('Usuarios') → Agrupa todos los endpoints bajo la
//   pestaña "Usuarios" en Swagger UI.

// @ApiBearerAuth() → A NIVEL DE CLASE: todos los endpoints
//   requieren un token JWT.

// @UseGuards(JwtAuthGuard, RolesGuard) → A NIVEL DE CLASE:
//   Todos los métodos pasan por ambos guards.
//   1. JwtAuthGuard → "¿Tienes token válido?" → 401 si no.
//   2. RolesGuard   → "¿Tu rol está permitido?" → 403 si no.

// ⚠️ @Roles('ADMIN') A NIVEL DE CLASE:
//   Solo ADMIN puede acceder a CUALQUIER endpoint de este controlador.
//   Ni RECEPTIONIST, ni TEACHER, ni STUDENT pueden crear usuarios,
//   suspender ni reactivar.
//
//   Esto es más estricto que SubjectsController (donde cada método
//   tiene sus propios roles) y que StudentsController (donde
//   register es público).
//
//   Lógica: gestionar cuentas de personal y suspender estudiantes
//   es una acción de ALTA RESPONSABILIDAD → solo ADMIN.

// @Controller('users') → Ruta base: /users/...
@ApiTags('Usuarios')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')  // ← Solo ADMIN para TODO el controlador
@Controller('users')
export class UsersController {

  // Inyección de dependencias: NestJS crea una instancia de
  // UsersService y la inyecta aquí automáticamente.
  constructor(private readonly usersService: UsersService) {}

  // ============================================================
  // POST /users
  // ============================================================
  // Crear un usuario interno (ADMIN, RECEPTIONIST o TEACHER).
  //
  // ⚠️ NO crea estudiantes. Los estudiantes se registran solos
  //    vía POST /students/register (público, en StudentsController).
  //
  // El body debe cumplir con CreateUserDto:
  //   - email, password, firstName, lastName → obligatorios
  //   - phone → opcional
  //   - role → 'ADMIN' | 'RECEPTIONIST' | 'TEACHER'
  //   - specialty, hireDate → obligatorios SOLO si role = 'TEACHER'
  //     (gracias a @ValidateIf en el DTO)
  //
  // Respuesta: 201 Created con los datos del usuario creado.
  @Post()
  @ApiOperation({
    summary: 'Crear administrador, recepcionista o docente',
  })
  create(@Body() dto: CreateUserDto) {
    // El service:
    //   1. Hashea la contraseña (bcrypt).
    //   2. Verifica que el email no exista (409 si existe).
    //   3. Inserta en la BD.
    //   4. Devuelve el usuario (sin passwordHash).
    return this.usersService.create(dto);
  }

  // ============================================================
  // PATCH /users/:id/suspend
  // ============================================================
  // Suspender administrativamente a un estudiante.
  //
  // ¿Por qué PATCH y no POST?
  //   - POST → "crear un recurso nuevo"
  //   - PATCH → "modificar parcialmente un recurso existente"
  //
  //   Suspender NO crea nada nuevo: cambia el ESTADO de un
  //   usuario existente (de ACTIVE → SUSPENDED). Por eso es PATCH.
  //
  //   Es semánticamente más correcto que POST, aunque en la
  //   práctica muchos equipos usan POST para "acciones".
  //   PATCH es la opción más RESTful aquí.
  //
  // :id → el ID del usuario a suspender (viene en la URL).
  //   Ejemplo: PATCH /users/abc-123/suspend
  //
  // Body: SuspendUserDto → solo un campo: `reason` (mínimo 5 chars).
  //   El motivo se guarda en la BD para auditoría
  //   ("¿por qué fue suspendido?").
  //
  // Respuesta: 200 OK con el usuario actualizado.
  @Patch(':id/suspend')
  @ApiOperation({
    summary: 'Suspender administrativamente a un alumno',
  })
  suspend(
    @Param('id') id: string,       // ← ID del usuario a suspender (de la URL)
    @Body() dto: SuspendUserDto,   // ← { reason: "Motivo..." } (del body)
  ) {
    // Se pasa `dto.reason` (no el dto completo) porque el service
    // solo necesita el motivo, no la estructura del DTO.
    // Es una decisión de diseño: el service no conoce DTOs,
    // solo trabaja con datos "puros".
    return this.usersService.suspendStudent(id, dto.reason);
  }

  // ============================================================
  // PATCH /users/:id/reactivate
  // ============================================================
  // Reactivar un usuario que estaba suspendido.
  //
  // Mismo patrón que suspend:
  //   - PATCH (cambia estado, no crea nada).
  //   - :id en la URL.
  //   - SIN body (no se necesita motivo para reactivar;
  //     el motivo de la suspensión ya quedó guardado).
  //
  // Lógica en el service:
  //   1. Buscar al usuario por ID.
  //   2. Verificar que esté en estado SUSPENDED.
  //      Si no → 409 Conflict ("no está suspendido").
  //   3. Cambiar estado a ACTIVE.
  //   4. Devolver el usuario actualizado.
  //
  // Respuesta: 200 OK con el usuario reactivado.
  @Patch(':id/reactivate')
  @ApiOperation({
    summary: 'Retirar la suspensión administrativa de un alumno',
  })
  reactivate(@Param('id') id: string) {
    // Sin @Body(): no hay datos en el cuerpo de la petición.
    // Solo se necesita el ID de la URL.
    return this.usersService.reactivateStudent(id);
  }
}   
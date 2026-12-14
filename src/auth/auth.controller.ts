// Decoradores de NestJS para inyección de parámetros y enrutado HTTP:
// - Body:     extrae el cuerpo JSON de la petición (validado por el DTO)
// - Controller: define la ruta base de todos los endpoints de esta clase
// - Get:      método HTTP GET (lectura de datos)
// - Post:     método HTTP POST (creación de datos / acciones)
// - Req:      da acceso al objeto "request" (aquí se usa para obtener request.user)
// - UseGuards: aplica guards de autenticación/autorización a un endpoint específico
import {
  Body,
  Controller,
  Get,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
// Decoradores de Swagger para documentación automática:
// - ApiBearerAuth:  indica que el endpoint requiere token Bearer (solo documentación)
// - ApiOperation:   describe brevemente qué hace el endpoint
// - ApiResponse:    documenta las respuestas esperadas (código HTTP + descripción)
// - ApiTags:        agrupa los endpoints por sección en la documentación
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

// Servicio con la lógica de negocio de autenticación (login, generación de tokens)
import { AuthService } from './auth.service';
// DTO de validación para el endpoint de login (email + password)
import { LoginDto } from './dto/login.dto';
// Guard de autenticación: valida el JWT en el header y asigna request.user
import { JwtAuthGuard } from './guards/jwt-auth/jwt-auth.guard';
// Guard de autorización: verifica que el rol del usuario esté en la lista de @Roles
import { RolesGuard } from './guards/roles/roles.guard';
// Decorador @Roles: declara qué roles pueden acceder al endpoint
import { Roles } from './decorators/roles.decorator';

// Interface local que describe la estructura de request.user después de
// que JwtStrategy.validate() lo asigna. Se define aquí (no en un archivo
// separado) porque solo se usa en este controlador.
//
// Nota: en un proyecto más grande, esta interface podría vivir en un
// archivo compartido (ej. types/authenticated-request.ts) si varios
// controladores la necesitan.
interface AuthenticatedRequest {
  user: {
    id: string;      // ID del usuario (cuid)
    email: string;   // Correo del usuario
    role: string;    // Rol actual (ADMIN, TEACHER, STUDENT, RECEPTIONIST)
    status: string;  // Estado de la cuenta (ACTIVE, SUSPENDED_*, etc.)
  };
}

// Agrupa estos endpoints bajo el tag "Autenticación" en Swagger
@ApiTags('Autenticación')
// Ruta base: /auth
//
// Nota: NO se aplica @UseGuards a nivel de clase porque el endpoint
// /auth/login NO requiere autenticación (es el que GENERA el token).
// Cada endpoint que sí lo necesita lo declara individualmente.
@Controller('auth')
export class AuthController {
  // Inyección del servicio de autenticación
  constructor(
    private readonly authService: AuthService,
  ) {}

  // POST /auth/login
  //
  // Este endpoint NO tiene guards: es el punto de entrada donde el usuario
  // presenta sus credenciales (email + password) y recibe a cambio un JWT.
  // Si se le agregara JwtAuthGuard aquí, sería un círculo vicioso:
  // "necesito un token para obtener un token".
  @Post('login')
  @ApiOperation({ summary: 'Iniciar sesión' })
  @ApiResponse({
    status: 201,
    description: 'Inicio de sesión exitoso.',
  })
  @ApiResponse({
    status: 401,
    description: 'Credenciales inválidas o cuenta sin acceso.',
  })
  // El body se valida automáticamente contra LoginDto (email + password)
  // gracias al ValidationPipe global de la app
  login(@Body() dto: LoginDto) {
    // El servicio verifica las credenciales contra la BD,
    // genera el JWT y lo retorna al cliente
    return this.authService.login(dto);
  }

  // GET /auth/profile
  //
  // Endpoint de "self-check": el usuario autenticado puede consultar
  // sus propios datos (id, email, role, status) para verificar que
  // su token sigue siendo válido y ver su estado actual.
  //
  // Solo usa JwtAuthGuard (sin RolesGuard) porque cualquier usuario
  // autenticado puede ver su propio perfil. No se necesita @Roles
  // porque la restricción es "cualquiera con token válido".
  @Get('profile')
  @UseGuards(JwtAuthGuard)
  // Documenta en Swagger que se requiere token Bearer
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Consultar perfil, rol y estado del usuario autenticado',
  })
  @ApiResponse({
    status: 200,
    description: 'Perfil del usuario autenticado.',
  })
  @ApiResponse({
    status: 401,
    description: 'Token inválido o cuenta sin acceso.',
  })
  // request.user fue asignado por JwtStrategy.validate() cuando el guard
  // validó el token. Aquí se accede directamente a esos datos.
  getProfile(@Req() request: AuthenticatedRequest) {
    // Retorna el mensaje y los datos del usuario tal como los
    // devolvió la strategy (id, email, role, status)
    return {
      message: 'Perfil del usuario autenticado.',
      user: request.user,
    };
  }

  // GET /auth/admin-test
  //
  // Endpoint de prueba para verificar que el flujo completo de
  // autenticación + autorización funciona correctamente:
  // - JwtAuthGuard valida el token
  // - RolesGuard verifica que el rol sea ADMIN
  //
  // Si un usuario con rol TEACHER intenta acceder → 403 Forbidden
  // Si un usuario sin token intenta acceder → 401 Unauthorized
  // Solo un ADMIN recibe 200 con el mensaje de éxito.
  @Get('admin-test')
  // Ambos guards en orden: primero autentica (¿tienes token válido?)
  // y luego autoriza (¿tu rol es ADMIN?)
  @UseGuards(JwtAuthGuard, RolesGuard)
  // Solo el rol ADMIN puede acceder a este endpoint
  @Roles('ADMIN')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Probar acceso exclusivo de administrador',
  })
  adminTest(@Req() request: AuthenticatedRequest) {
    // Si llegaste aquí, significa que:
    // 1. El token era válido (JwtAuthGuard pasó)
    // 2. El rol es ADMIN (RolesGuard pasó)
    return {
      message: 'Acceso administrativo autorizado.',
      user: request.user,
    };
  }
}   
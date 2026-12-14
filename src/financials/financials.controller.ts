// Decoradores de NestJS para inyección de parámetros y enrutado HTTP:
// - Body:     extrae el cuerpo JSON de la petición (validado por el DTO)
// - Controller: define la ruta base de todos los endpoints de esta clase
// - Get:      método HTTP GET (lectura de datos)
// - Post:     método HTTP POST (creación de datos / acciones)
// - Req:      da acceso al objeto "request" (aquí se usa para obtener request.user)
// - UseGuards: aplica guards de autenticación/autorización a nivel de clase
import {
  Body,
  Controller,
  Get,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
// Decoradores de Swagger para documentación automática:
// - ApiBearerAuth:  indica que se requiere token Bearer (documentación)
// - ApiOperation:   describe brevemente qué hace el endpoint (con summary + description)
// - ApiResponse:    documenta las respuestas esperadas (código HTTP + descripción)
// - ApiTags:        agrupa los endpoints por sección en la documentación
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

// Servicio con la lógica de negocio de finanzas:
// crear obligaciones manuales, procesar vencimientos y consultar estado de cuenta
import { FinancialsService } from './financials.service';
// DTO de validación para crear una obligación manual (studentId, description, amount, dueDate)
import { CreateObligationDto } from './dto/create-obligation.dto';

// Guard de autenticación: valida el JWT y asigna request.user
import { JwtAuthGuard } from '../auth/guards/jwt-auth/jwt-auth.guard';
// Guard de autorización: verifica que el rol esté en la lista de @Roles
import { RolesGuard } from '../auth/guards/roles/roles.guard';
// Decorador @Roles: declara qué roles pueden acceder al endpoint
import { Roles } from '../auth/decorators/roles.decorator';

// Agrupa estos endpoints bajo el tag "Finanzas" en Swagger
@ApiTags('Finanzas')
// Documenta que se requiere token Bearer en todos los endpoints
@ApiBearerAuth()
// Ruta base: /financials
@Controller('financials')
// Aplica ambos guards a nivel de CLASE:
// - JwtAuthGuard: valida el token (401 si no hay o es inválido)
// - RolesGuard:   verifica el rol (403 si no es el permitido)
//
// Nota: NO se pone @Roles a nivel de clase porque cada endpoint tiene
// un conjunto diferente de roles permitidos:
// - /obligations → ADMIN, RECEPTIONIST
// - /process-overdue → solo ADMIN
// - /me → solo STUDENT
//
// Si se pusiera @Roles('ADMIN') en la clase, el endpoint /me (STUDENT)
// nunca sería accesible. Por eso cada método declara su propio @Roles.
@UseGuards(JwtAuthGuard, RolesGuard)
export class FinancialsController {
  // Inyección del servicio de finanzas
  constructor(
    private readonly financialsService: FinancialsService,
  ) {}

  // POST /financials/obligations
  //
  // Permite a un ADMIN o RECEPTIONIST registrar un cargo manual a un estudiante.
  // Ejemplos de uso:
  // - Cobrar material didáctico
  // - Registrar una cuota especial (excursión, examen extra)
  // - Cargar una multa por daño a equipo
  //
  // La categoría se fija como 'OTHER' en el servicio (no se envía por el DTO)
  // porque las categorías ENROLLMENT y MONTHLY se generan automáticamente
  // por el sistema al inscribirse o al processar mensualidades.
  //
  // Posibles respuestas:
  // - 201: obligación creada correctamente
  // - 400: datos inválidos (estudiante no existe, monto inválido, etc.)
  // - 403: el usuario no tiene rol ADMIN ni RECEPTIONIST
  @Post('obligations')
  @Roles('ADMIN', 'RECEPTIONIST')
  @ApiOperation({
    summary: 'Registrar una obligación financiera adicional',
    description:
      'Crea una obligación de categoría OTHER para un estudiante.',
  })
  @ApiResponse({
    status: 201,
    description: 'Obligación registrada correctamente.',
  })
  // El body se valida automáticamente contra CreateObligationDto:
  // - studentId: string no vacío (ID cuid del estudiante)
  // - description: string de 3 a 150 caracteres
  // - amount: número de 0.01 a 99999999.99 (2 decimales máx)
  // - dueDate: string en formato YYYY-MM-DD
  createManualObligation(
    @Body() dto: CreateObligationDto,
  ) {
    // El servicio verificará que el studentId corresponda a un estudiante
    // real y activo, y creará la obligación en la BD
    return this.financialsService.createManualObligation(dto);
  }

  // POST /financials/process-overdue
  //
  // Endpoint de mantenimiento: ejecuta manualmente el proceso de vencimientos.
  // Normalmente este proceso lo haría un cron job (ej. cada noche a las 00:00),
  // pero se expone como endpoint para:
  // - Probar el flujo en desarrollo sin esperar al cron
  // - Ejecutarlo manualmente si el cron falló
  // - Forzar un "recálculo" después de una corrección de datos
  //
  // ¿Qué hace exactamente? (lógica en el servicio):
  // 1. Busca obligaciones PENDING con dueDate < hoy → las marca como OVERDUE
  // 2. Busca estudiantes con obligaciones OVERDUE → los suspende (SUSPENDED_FOR_DEBT)
  // 3. Busca estudiantes SUSPENDED_FOR_DEBT sin deudas vencidas → los reactiva (ACTIVE)
  //
  // Solo accesible por ADMIN: es una operación de alto impacto que afecta
  // el estado de múltiples cuentas simultáneamente.
  @Post('process-overdue')
  @Roles('ADMIN')
  @ApiOperation({
    summary: 'Ejecutar manualmente el proceso de vencimientos',
    description:
      'Marca obligaciones vencidas y actualiza las suspensiones por adeudo. Exclusivo para ADMIN.',
  })
  @ApiResponse({
    status: 201,
    description: 'Proceso financiero ejecutado.',
  })
  // No recibe body ni parámetros: el servicio usa la fecha actual
  // para determinar qué obligaciones han vencido
  processOverdueObligations() {
    return this.financialsService.processOverdueObligations();
  }

  // GET /financials/me
  //
  // El estudiante autenticado consulta su "estado de cuenta":
  // todas sus obligaciones (pendientes, pagadas, vencidas) con su
  // detalle de pagos.
  //
  // La ruta "/me" es una convención REST para "los recursos del
  // usuario autenticado" (similar a /enrollments/me o /assignments/my-submissions).
  //
  // Solo accesible por STUDENT: un ADMIN o RECEPTIONIST no tiene
  // "estado de cuenta" propio (ellos gestionan el de otros).
  @Get('me')
  @Roles('STUDENT')
  @ApiOperation({
    summary: 'Consultar el estado de cuenta del estudiante autenticado',
  })
  // El ID del estudiante se extrae del token (request.user.id),
  // no de la URL. El estudiante no puede consultar el estado
  // de cuenta de otro.
  getMyStatement(
    @Req()
    request: {
      user: {
        id: string,  // ID del estudiante autenticado (extraído del JWT)
      };
    },
  ) {
    return this.financialsService.getMyStatement(request.user.id);
  }
}   
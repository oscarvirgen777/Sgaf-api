// Decoradores de NestJS para inyección de parámetros y enrutado
import {
  Body,        // Extrae el body JSON de la petición
  Controller,  // Define la ruta base del controlador
  Get,         // Verbo HTTP GET
  Param,       // Extrae un parámetro de la URL (ej. :id)
  Post,        // Verbo HTTP POST
  UseGuards,   // Aplica guards de autenticación/autorización al controlador completo
} from '@nestjs/common';
// Decoradores de Swagger para documentación automática de la API
import {
  ApiBearerAuth,   // Indica en Swagger que se requiere un token Bearer
  ApiOperation,    // Describe la operación (summary) en la documentación
  ApiResponse,     // Documenta las respuestas esperadas
  ApiTags,         // Agrupa endpoints por tag en Swagger
} from '@nestjs/swagger';

// Guard de autenticación: valida el JWT en el header Authorization
import { JwtAuthGuard } from '../auth/guards/jwt-auth/jwt-auth.guard';
// Guard de autorización: verifica que el rol del usuario esté en la lista permitida
import { RolesGuard } from '../auth/guards/roles/roles.guard';
// Decorador @Roles: declara qué roles pueden acceder al endpoint
import { Roles } from '../auth/decorators/roles.decorator';

// Servicio con la lógica de negocio de períodos académicos
import { AcademicPeriodsService } from './academic-periods.service';
// DTO de validación para la creación de períodos
import { CreateAcademicPeriodDto } from './dto/create-academic-period.dto';

// Agrupa estos endpoints bajo el tag "Períodos académicos" en Swagger
@ApiTags('Períodos académicos')
// Requiere token Bearer en todos los endpoints de este controlador
@ApiBearerAuth()
// Aplica ambos guards: primero autentica (JWT) y luego autoriza (rol)
@UseGuards(JwtAuthGuard, RolesGuard)
// Ruta base: /academic-periods
@Controller('academic-periods')
export class AcademicPeriodsController {
  // Inyección de dependencias del servicio
  constructor(
    private readonly academicPeriodsService: AcademicPeriodsService,
  ) {}

  // POST /academic-periods
  // Solo accesible por ADMIN
  @Post()
  @Roles('ADMIN')
  @ApiOperation({
    summary: 'Crear un período académico',
  })
  @ApiResponse({
    status: 201,
    description: 'Período académico creado correctamente.',
  })
  // Recibe el body validado por CreateAcademicPeriodDto (ValidationPipe global)
  create(@Body() dto: CreateAcademicPeriodDto) {
    return this.academicPeriodsService.create(dto);
  }

  // GET /academic-periods
  // Accesible por todos los roles autenticados
  @Get()
  @Roles('ADMIN', 'RECEPTIONIST', 'TEACHER', 'STUDENT')
  @ApiOperation({
    summary: 'Consultar períodos académicos',
  })
  findAll() {
    return this.academicPeriodsService.findAll();
  }

  // GET /academic-periods/:id
  // Accesible por todos los roles autenticados
  @Get(':id')
  @Roles('ADMIN', 'RECEPTIONIST', 'TEACHER', 'STUDENT')
  @ApiOperation({
    summary: 'Consultar un período académico por ID',
  })
  // Extrae el parámetro :id de la URL
  findOne(@Param('id') id: string) {
    return this.academicPeriodsService.findOne(id);
  }
}   

import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

import { JwtAuthGuard } from '../auth/guards/jwt-auth/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';

import { QueryStudentsDto } from './dto/query-students.dto';
import { RegisterStudentDto } from './dto/register-student.dto';
import { StudentsService } from './students.service';

@ApiTags('Estudiantes')
@Controller('students')
export class StudentsController {
  constructor(
    private readonly studentsService: StudentsService,
  ) {}

  // Registro público de estudiantes.
  @Post('register')
  @ApiOperation({
    summary: 'Registrar un estudiante',
    description:
      'Crea una cuenta pendiente de aprobación y genera su obligación de inscripción.',
  })
  @ApiResponse({
    status: 201,
    description:
      'Registro creado. La cuenta queda pendiente de aprobación.',
  })
  @ApiResponse({
    status: 409,
    description: 'Ya existe una cuenta con ese correo.',
  })
  register(@Body() dto: RegisterStudentDto) {
    return this.studentsService.register(dto);
  }

  // Consultar estudiantes.
  @Get()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN', 'RECEPTIONIST')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Consultar estudiantes con búsqueda, filtros y paginación',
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
    return this.studentsService.findAll(query);
  }

  // Aprobar estudiantes.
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
    return this.studentsService.approveStudent(id);
  }
}

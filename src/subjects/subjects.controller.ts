
import {
  Body,
  Controller,
  Get,
  Param,
  Post,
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

import { SubjectsService } from './subjects.service';
import { CreateSubjectDto } from './dto/create-subject.dto';

@ApiTags('Materias')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('subjects')
export class SubjectsController {
  constructor(private readonly subjectsService: SubjectsService) {}

  @Post()
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Crear una materia' })
  @ApiResponse({ status: 201, description: 'Materia creada correctamente.' })
  create(@Body() dto: CreateSubjectDto) {
    return this.subjectsService.create(dto);
  }

  @Get()
  @Roles('ADMIN', 'RECEPTIONIST', 'TEACHER', 'STUDENT')
  @ApiOperation({ summary: 'Consultar catálogo de materias' })
  findAll() {
    return this.subjectsService.findAll();
  }

  @Get(':id')
  @Roles('ADMIN', 'RECEPTIONIST', 'TEACHER', 'STUDENT')
  @ApiOperation({ summary: 'Consultar una materia por ID' })
  findOne(@Param('id') id: string) {
    return this.subjectsService.findOne(id);
  }
}

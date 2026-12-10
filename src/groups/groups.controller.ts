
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

import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

import { JwtAuthGuard } from '../auth/guards/jwt-auth/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';

import { GroupsService } from './groups.service';
import { CreateGroupDto } from './dto/create-group.dto';
import { ReassignGroupTeacherDto } from './dto/reassign-group-teacher.dto';

interface AuthenticatedRequest {
  user: {
    id: string;
    role: string;
  };
}

@ApiTags('Grupos académicos')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('groups')
export class GroupsController {
  constructor(private readonly groupsService: GroupsService) {}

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

  @Patch(':id/teacher')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Reasignar docente de un grupo' })
  @ApiResponse({
    status: 200,
    description: 'Docente reasignado correctamente.',
  })
  reassignTeacher(
    @Param('id') id: string,
    @Body() dto: ReassignGroupTeacherDto,
  ) {
    return this.groupsService.reassignTeacher(id, dto.teacherId);
  }

  @Get()
  @Roles('ADMIN', 'RECEPTIONIST', 'TEACHER', 'STUDENT')
  @ApiOperation({ summary: 'Consultar grupos académicos' })
  findAll(@Req() req: AuthenticatedRequest) {
    return this.groupsService.findAll(req.user.role, req.user.id);
  }

  @Get(':id')
  @Roles('ADMIN', 'RECEPTIONIST', 'TEACHER', 'STUDENT')
  @ApiOperation({ summary: 'Consultar un grupo por ID' })
  findOne(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.groupsService.findOne(
      id,
      req.user.role,
      req.user.id,
    );
  }
}


import {
  Body,
  Controller,
  Get,
  Param,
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

import { AssignmentsService } from './assignments.service';
import { CreateAssignmentDto } from './dto/create-assignment.dto';
import { SubmitAssignmentDto } from './dto/submit-assignment.dto';
import { GradeSubmissionDto } from './dto/grade-submission.dto';

@ApiTags('LMS - Actividades')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('assignments')
export class AssignmentsController {
  constructor(
    private readonly assignmentsService: AssignmentsService,
  ) {}

  @Post('group/:groupId')
  @Roles('TEACHER')
  @ApiOperation({ summary: 'Publicar una actividad en un grupo propio' })
  create(
    @Param('groupId') groupId: string,
    @Req() request: { user: { id: string } },
    @Body() dto: CreateAssignmentDto,
  ) {
    return this.assignmentsService.create(
      request.user.id,
      groupId,
      dto,
    );
  }

  @Get('my-submissions')
  @Roles('STUDENT')
  @ApiOperation({
    summary: 'Consultar mis entregas y calificaciones',
  })
  @ApiResponse({
    status: 200,
    description: 'Entregas del estudiante autenticado.',
  })
  findMySubmissions(
    @Req() request: { user: { id: string } },
  ) {
    return this.assignmentsService.findMySubmissions(
      request.user.id,
    );
  }

  @Get('group/:groupId')
  @Roles('TEACHER', 'STUDENT')
  @ApiOperation({ summary: 'Consultar actividades de un grupo' })
  findByGroup(
    @Param('groupId') groupId: string,
    @Req() request: { user: { id: string } },
  ) {
    return this.assignmentsService.findByGroup(
      groupId,
      request.user.id,
    );
  }

  @Post(':id/submit')
  @Roles('STUDENT')
  @ApiOperation({ summary: 'Entregar una actividad' })
  @ApiResponse({ status: 201, description: 'Actividad entregada.' })
  submit(
    @Param('id') id: string,
    @Req() request: { user: { id: string } },
    @Body() dto: SubmitAssignmentDto,
  ) {
    return this.assignmentsService.submit(
      request.user.id,
      id,
      dto,
    );
  }

  @Post('submissions/:id/grade')
  @Roles('TEACHER')
  @ApiOperation({ summary: 'Calificar una entrega' })
  grade(
    @Param('id') id: string,
    @Req() request: { user: { id: string } },
    @Body() dto: GradeSubmissionDto,
  ) {
    return this.assignmentsService.grade(
      request.user.id,
      id,
      dto,
    );
  }
}

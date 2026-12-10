
import {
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

import { EnrollmentsService } from './enrollments.service';

interface AuthenticatedRequest {
  user: {
    id: string;
    role: string;
  };
}

@ApiTags('Inscripciones')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('STUDENT')
@Controller('enrollments')
export class EnrollmentsController {
  constructor(
    private readonly enrollmentsService: EnrollmentsService,
  ) {}

  @Post(':groupId')
  @ApiOperation({
    summary: 'Inscribir al estudiante autenticado en un grupo',
  })
  @ApiResponse({
    status: 201,
    description: 'Inscripción realizada correctamente.',
  })
  @ApiResponse({
    status: 403,
    description: 'Cuenta inactiva, suspendida o sin perfil de estudiante.',
  })
  @ApiResponse({
    status: 409,
    description: 'Cupo, créditos, duplicidad o cruce de horarios.',
  })
  create(
    @Param('groupId') groupId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.enrollmentsService.create(
      request.user.id,
      groupId,
    );
  }

  @Get('me')
  @ApiOperation({
    summary: 'Consultar mis inscripciones',
  })
  findMyEnrollments(
    @Req() request: AuthenticatedRequest,
  ) {
    return this.enrollmentsService.findMyEnrollments(
      request.user.id,
    );
  }
}

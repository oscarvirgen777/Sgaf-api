
import {
  Body,
  Controller,
  Get,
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

import { FinancialsService } from './financials.service';
import { CreateObligationDto } from './dto/create-obligation.dto';

import { JwtAuthGuard } from '../auth/guards/jwt-auth/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';

@ApiTags('Finanzas')
@ApiBearerAuth()
@Controller('financials')
@UseGuards(JwtAuthGuard, RolesGuard)
export class FinancialsController {
  constructor(
    private readonly financialsService: FinancialsService,
  ) {}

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
  createManualObligation(
    @Body() dto: CreateObligationDto,
  ) {
    return this.financialsService.createManualObligation(dto);
  }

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
  processOverdueObligations() {
    return this.financialsService.processOverdueObligations();
  }

  @Get('me')
  @Roles('STUDENT')
  @ApiOperation({
    summary: 'Consultar el estado de cuenta del estudiante autenticado',
  })
  getMyStatement(
    @Req()
    request: {
      user: {
        id: string;
      };
    },
  ) {
    return this.financialsService.getMyStatement(request.user.id);
  }
}

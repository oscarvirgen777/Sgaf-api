
import { ApiProperty } from '@nestjs/swagger';
import {
  IsIn,
  IsString,
} from 'class-validator';

export class VerifyPaymentDto {
  @ApiProperty({
    enum: ['APPROVED', 'REJECTED'],
    example: 'APPROVED',
    description: 'Resultado de la verificación del pago.',
  })
  @IsString()
  @IsIn(['APPROVED', 'REJECTED'])
  status: 'APPROVED' | 'REJECTED';
}

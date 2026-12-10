
import { Transform } from 'class-transformer';
import {
  ApiProperty,
  ApiPropertyOptional,
} from '@nestjs/swagger';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class CreateManualPaymentDto {
  @ApiProperty({
    example: 'cmxxxxxxxxxxxxxxxxxxxxxxx',
    description: 'ID de la obligación que se desea pagar.',
  })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  obligationId: string;

  @ApiProperty({
    enum: ['CASH', 'BANK_TRANSFER'],
    example: 'CASH',
    description: 'Método de pago manual.',
  })
  @IsIn(['CASH', 'BANK_TRANSFER'])
  method: 'CASH' | 'BANK_TRANSFER';

  @ApiPropertyOptional({
    example: 'TRANSFER-2026-001',
    description: 'Referencia del comprobante, si existe.',
    maxLength: 100,
  })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(100)
  reference?: string;
}

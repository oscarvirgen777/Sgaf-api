
import {
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

class MockPayMetadataDto {
  @IsString()
  order_id: string;
}

export class MockPayWebhookDto {
  @IsIn(['payment.succeeded', 'payment.failed'])
  event: string;

  @IsString()
  id: string;

  @IsNumber()
  amount: number;

  @IsString()
  currency: string;

  @IsIn(['SUCCEEDED', 'FAILED'])
  status: string;

  @IsOptional()
  @IsString()
  failure_reason?: string;

  @IsObject()
  @ValidateNested()
  @Type(() => MockPayMetadataDto)
  metadata: MockPayMetadataDto;
}

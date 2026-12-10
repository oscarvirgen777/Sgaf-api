
import { Transform } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import {
  IsIn,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

const WEEK_DAYS = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY',
];

export class CreateScheduleDto {
  @ApiProperty({
    example: 'ID_DEL_GRUPO',
    description: 'Identificador del grupo.',
  })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  groupId: string;

  @ApiProperty({
    enum: WEEK_DAYS,
    example: 'MONDAY',
  })
  @IsIn(WEEK_DAYS)
  day: string;

  @ApiProperty({
    example: '08:00',
    description: 'Hora de inicio en formato HH:mm.',
  })
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  startTime: string;

  @ApiProperty({
    example: '09:30',
    description: 'Hora de finalización en formato HH:mm.',
  })
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  endTime: string;
}

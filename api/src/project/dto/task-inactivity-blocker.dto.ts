import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class TaskInactivityBlockerDto {
  @ApiProperty({ description: 'Days of inactivity after which a task is flagged.', minimum: 1, maximum: 365 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  daysInactive!: number;
}

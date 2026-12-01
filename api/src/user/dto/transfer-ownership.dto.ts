import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class TransferOwnershipDto {
  @ApiProperty({ format: 'uuid', description: 'Project to transfer.' })
  @IsUUID()
  projectId!: string;

  @ApiProperty({ format: 'uuid', description: 'User id of the active member who becomes owner.' })
  @IsUUID()
  newOwnerUserId!: string;
}

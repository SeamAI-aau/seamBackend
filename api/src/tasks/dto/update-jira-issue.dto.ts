import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';

export class UpdateJiraIssueDto {
  @ApiPropertyOptional({
    description: 'New issue summary/title in Jira.',
    example: 'Fix upload retry logic',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  summary?: string;

  @ApiPropertyOptional({
    description: 'Priority name (as shown in Jira), e.g. Highest/High/Medium/Low/Lowest.',
    example: 'High',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  priorityName?: string;

  @ApiPropertyOptional({
    description: 'Jira assignee accountId. Set null to unassign (when permitted by Jira).',
    example: '557058:abc123',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsString()
  @MaxLength(128)
  assigneeAccountId?: string | null;
}

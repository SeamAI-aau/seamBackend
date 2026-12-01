import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  GITHUB_REPO_URL_MESSAGE,
  GITHUB_REPO_URL_PATTERN,
} from '../../integrations/github/dto/link-repo.dto';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, IsUrl, Matches, MaxLength } from 'class-validator';

export class UpdateProjectDto {
  @ApiPropertyOptional({
    example: 'Payments Squad — Q2 Standups',
    description: 'Project name.',
    maxLength: 100,
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({
    example: 'Tracks standup action items for the Payments squad.',
    description: 'Project description.',
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({
    example: 'https://github.com/acme/repo',
    description: 'GitHub repository URL for the project.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  @IsUrl()
  @Matches(GITHUB_REPO_URL_PATTERN, { message: GITHUB_REPO_URL_MESSAGE })
  githubRepoUrl?: string;

  @ApiPropertyOptional({
    example: 'PROJ',
    description:
      'Jira project key (e.g. PROJ, MYTEAM). Used when syncing approved tasks to Jira. ' +
      'List keys via GET /integrations/jira/available-projects after OAuth, or set via POST /integrations/jira/link/:projectId.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  jiraProjectKey?: string;
}

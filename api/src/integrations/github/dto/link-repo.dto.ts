import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsUrl, Matches, MaxLength } from 'class-validator';

export const GITHUB_REPO_URL_PATTERN = /^https?:\/\/github\.com\/[^/]+\/[^/]+\/?$/i;
export const GITHUB_REPO_URL_MESSAGE =
  'Must be a valid GitHub repository URL (e.g. https://github.com/owner/repo)';

export class LinkRepoDto {
  @ApiProperty({
    example: 'https://github.com/acme/payments-api',
    description:
      'Full GitHub repository URL. Obtain from GET /integrations/github/available-repositories after OAuth, or use https://github.com/owner/repo.',
  })
  @IsString()
  @IsUrl()
  @MaxLength(300)
  @Matches(GITHUB_REPO_URL_PATTERN, { message: GITHUB_REPO_URL_MESSAGE })
  repoUrl!: string;
}

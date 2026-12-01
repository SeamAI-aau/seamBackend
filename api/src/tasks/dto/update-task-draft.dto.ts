import { ApiPropertyOptional } from '@nestjs/swagger';
import { AtLeastOneField } from '../../common/validators/at-least-one-field.validator';
import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Allows a developer to edit a task draft before approving (and before Jira sync).
 */
export class UpdateTaskDraftDto {
  /** Carrier for the at-least-one-field rule (never set by clients). */
  @AtLeastOneField(['title', 'description'])
  readonly _atLeastOne?: undefined;

  @ApiPropertyOptional({
    example: 'Implement retry backoff for Stripe webhooks',
    description: 'Optional task title update (will be used as Jira summary when approved).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  title?: string;

  @ApiPropertyOptional({
    example:
      'Please add exponential backoff with jitter for webhook retries. Ensure idempotency keys are used.',
    description:
      'Optional task description update (will be used as Jira description when approved).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;
}

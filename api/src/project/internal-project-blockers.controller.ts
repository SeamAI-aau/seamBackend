import {
  UnauthorizedException,
  Controller,
  Post,
  Param,
  Body,
  Headers,
  HttpCode,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeSecretEqual } from '../common/utils/timing-safe-secret.util';
import { PrismaService } from '../prisma/prisma.service';
import { TaskStatus } from '@prisma/client';
import { CiFailureBlockerDto } from './dto/ci-failure-blocker.dto';
import { TaskInactivityBlockerDto } from './dto/task-inactivity-blocker.dto';

const WORKER_SECRET_HEADER = 'x-worker-secret';

/**
 * Internal API for system-generated project blockers (CI failures, task inactivity).
 * Not protected by JWT; uses the same shared secret header as the meeting worker.
 */
@Controller('internal/projects')
export class InternalProjectBlockersController {
  constructor(private readonly config: ConfigService, private readonly prisma: PrismaService) {}

  @Post(':id/blockers/ci-failure')
  @HttpCode(200)
  async createCiFailureBlocker(
    @Param('id') projectId: string,
    @Body() body: CiFailureBlockerDto,
    @Headers(WORKER_SECRET_HEADER) secret: string | undefined,
  ): Promise<{ message: string }> {
    this.ensureSecret(secret);

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    await this.prisma.transcriptBlocker.create({
      data: {
        projectId,
        meetingId: null,
        category: 'ci_failure',
        message: body.message,
      },
    });

    return { message: 'Created' };
  }

  @Post(':id/blockers/task-inactivity')
  @HttpCode(200)
  async createTaskInactivityBlockers(
    @Param('id') projectId: string,
    @Body() body: TaskInactivityBlockerDto,
    @Headers(WORKER_SECRET_HEADER) secret: string | undefined,
  ): Promise<{ created: number }> {
    this.ensureSecret(secret);

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    const days = body.daysInactive;

    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);

    const tasks = await this.prisma.task.findMany({
      where: {
        status: TaskStatus.SENT_TO_DEVELOPER,
        updatedAt: { lt: cutoff },
        meeting: { projectId },
      },
      include: {
        assignee: true,
      },
    });

    if (tasks.length === 0) {
      return { created: 0 };
    }

    const candidates = [
      ...new Set(
        tasks.map((task) => {
          const assigneeLabel = task.assignee?.name || task.assignee?.email || 'developer';
          return `Task "${task.title}" assigned to ${assigneeLabel} has been inactive for ${days} days.`;
        }),
      ),
    ];

    // Deduplicate: transcript blockers have no resolved flag or task id, so an identical
    // inactivity message for this project means the blocker already exists.
    const existing = await this.prisma.transcriptBlocker.findMany({
      where: { projectId, category: 'task_inactivity', message: { in: candidates } },
      select: { message: true },
    });
    const existingMessages = new Set(existing.map((b) => b.message));
    const messages = candidates.filter((m) => !existingMessages.has(m));

    if (messages.length === 0) {
      return { created: 0 };
    }

    await this.prisma.transcriptBlocker.createMany({
      data: messages.map((message) => ({
        projectId,
        meetingId: null,
        category: 'task_inactivity',
        message,
      })),
    });

    return { created: messages.length };
  }

  private ensureSecret(secret: string | undefined): void {
    const expected = this.config.get<string>('WORKER_SECRET');

    if (!expected) {
      throw new UnauthorizedException('Worker secret not configured');
    }

    if (!timingSafeSecretEqual(secret, expected)) {
      throw new UnauthorizedException('Invalid worker secret');
    }
  }
}

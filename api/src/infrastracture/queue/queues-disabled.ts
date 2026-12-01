import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { parse } from 'dotenv';

/**
 * Whether BullMQ-backed queues are disabled (`DISABLE_QUEUES=true`).
 *
 * Limitation: `imports`/`providers` of the queue-related modules are chosen when the module
 * files are imported, which is before ConfigModule has populated anything, so ConfigService
 * cannot be used for this decision. Instead we read the same .env files ConfigModule uses
 * (see config/config.module.ts). Real process env takes precedence, exactly like ConfigModule.
 * Files are only parsed, process.env is not mutated.
 */
export function isQueuesDisabled(): boolean {
  const fromProcess = process.env.DISABLE_QUEUES;
  if (fromProcess !== undefined) return fromProcess === 'true';

  const cwd = process.cwd();
  const candidates = [
    join(cwd, 'api', 'src', '.env'),
    join(cwd, 'api', '.env'),
    join(cwd, 'src', '.env'),
    join(cwd, '.env'),
  ];
  // ConfigModule gives earlier files precedence.
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const value = parse(readFileSync(file))['DISABLE_QUEUES'];
      if (value !== undefined) return value === 'true';
    } catch {
      // unreadable env file: ignore
    }
  }
  return false;
}

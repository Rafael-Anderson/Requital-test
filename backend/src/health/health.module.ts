import { Module } from '@nestjs/common';
import { PlatformHealthModule } from '../platform-health/platform-health.module';
import { HealthController } from './health.controller';

// No providers of its own — DatabaseService comes from the @Global()
// DatabaseModule (see database/database.module.ts), injectable anywhere
// without re-importing it here.
@Module({
  imports: [PlatformHealthModule],
  controllers: [HealthController],
})
export class HealthModule {}

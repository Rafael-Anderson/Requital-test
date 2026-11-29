import { Module } from '@nestjs/common';
import { PlatformAuthModule } from '../platform-auth/platform-auth.module';
import { PlatformAdminModule } from '../platform-admin/platform-admin.module';
import { PlatformConfigController } from './platform-config.controller';
import { PlatformConfigService } from './platform-config.service';

// Loads the platform settings into the process-wide store at boot and keeps it
// fresh; readers use platformEnv() from platform-config.store.ts directly.
@Module({
  imports: [PlatformAuthModule, PlatformAdminModule],
  controllers: [PlatformConfigController],
  providers: [PlatformConfigService],
  exports: [PlatformConfigService],
})
export class PlatformConfigModule {}

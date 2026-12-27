import { Global, Module } from '@nestjs/common';
import { PlatformAdminModule } from '../platform-admin/platform-admin.module';
import { PlatformAuthModule } from '../platform-auth/platform-auth.module';
import { PlatformSwitchesController } from './platform-switches.controller';
import { PlatformSwitchesService } from './platform-switches.service';

// Global: anything may ask whether a switch is on.
@Global()
@Module({
  imports: [PlatformAuthModule, PlatformAdminModule],
  controllers: [PlatformSwitchesController],
  providers: [PlatformSwitchesService],
  exports: [PlatformSwitchesService],
})
export class PlatformSwitchesModule {}

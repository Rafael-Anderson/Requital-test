import { Module } from '@nestjs/common';
import { StorageService } from './storage.service';
import { resolveStorageProvider } from './storage-provider.factory';
import { UploadsController } from './uploads.controller';
import { StaffFilesService } from './staff-files.service';
import { BranchRolesModule } from '../branch-roles/branch-roles.module';
import { JobsModule } from '../jobs/jobs.module';
import { PhotoSizesSweepService } from './photo-sizes-sweep.service';

@Module({
  imports: [BranchRolesModule, JobsModule],
  controllers: [UploadsController],
  providers: [
    StaffFilesService,
    PhotoSizesSweepService,
    // Resolved once at module registration — same "construct the
    // env-driven strategy via useFactory" shape as AllExceptionsFilter's
    // ErrorTrackingProvider in app.module.ts, and for the same reason: a
    // misconfigured STORAGE_PROVIDER=s3 (missing S3_* vars) should fail
    // loudly at boot, not confusingly on the first upload request.
    {
      provide: StorageService,
      useFactory: () => new StorageService(resolveStorageProvider()),
    },
  ],
  exports: [StorageService],
})
export class StorageModule {}

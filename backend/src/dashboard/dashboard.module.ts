import { Module } from '@nestjs/common';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { HomeService } from './home.service';
import { FeaturesModule } from '../features/features.module';
import { BranchRolesModule } from '../branch-roles/branch-roles.module';

@Module({
  imports: [BranchRolesModule, FeaturesModule],
  controllers: [DashboardController],
  providers: [DashboardService, HomeService],
})
export class DashboardModule {}

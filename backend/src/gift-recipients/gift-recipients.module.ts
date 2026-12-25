import { Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module';
import { RegionsModule } from '../regions/regions.module';
import { GiftRecipientsService } from './gift-recipients.service';
import { OccasionRemindersService } from './occasion-reminders.service';
import { PublicRemindersController } from './public-reminders.controller';

@Module({
  imports: [JobsModule, RegionsModule],
  controllers: [PublicRemindersController],
  providers: [GiftRecipientsService, OccasionRemindersService],
  exports: [GiftRecipientsService],
})
export class GiftRecipientsModule {}

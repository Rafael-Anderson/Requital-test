import { Module } from '@nestjs/common';
import { OrderNotificationsService } from './order-notifications.service';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { JobsModule } from '../jobs/jobs.module';
import { WhatsAppOrderConfirmationService } from './whatsapp-order-confirmation.service';

@Module({
  imports: [WhatsAppModule, JobsModule],
  providers: [OrderNotificationsService, WhatsAppOrderConfirmationService],
  exports: [OrderNotificationsService, WhatsAppOrderConfirmationService],
})
export class OrderNotificationsModule {}

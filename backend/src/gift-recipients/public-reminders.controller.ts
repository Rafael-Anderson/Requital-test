import { Controller, Get, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../auth/decorators/public.decorator';
import { OccasionRemindersService } from './occasion-reminders.service';

// The link in a reminder email. GET only reads, because mail scanners open links;
// POST acts, and is also the target of the mail app's own unsubscribe button.
@Controller('public/reminders')
export class PublicRemindersController {
  constructor(private readonly service: OccasionRemindersService) {}

  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Public()
  @Get('stop')
  lookup(@Query('token') token?: string) {
    return this.service.lookup(token);
  }

  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Public()
  @Post('stop')
  stop(@Query('token') token?: string) {
    return this.service.stop(token);
  }
}

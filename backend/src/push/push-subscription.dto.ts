import { IsString, Matches, MaxLength } from 'class-validator';

export class PushSubscriptionDto {
  @IsString()
  @MaxLength(1000)
  endpoint!: string;

  @Matches(/^[A-Za-z0-9_-]{80,100}$/)
  p256dh!: string;

  @Matches(/^[A-Za-z0-9_-]{16,32}$/)
  auth!: string;
}

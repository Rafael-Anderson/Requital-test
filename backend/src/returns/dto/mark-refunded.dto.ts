import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class MarkRefundedDto {
  // How it was paid back, for whoever looks at the order later.
  @IsString()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @MinLength(3, { message: 'Write a short note about how it was refunded' })
  @MaxLength(500)
  note: string;
}

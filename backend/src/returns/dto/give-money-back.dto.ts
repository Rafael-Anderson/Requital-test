import { Transform } from 'class-transformer';
import {
  IsIn,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class GiveMoneyBackDto {
  // What the staff member saw on the screen. The server works the amount out itself and
  // refuses when this is no longer it.
  @IsString()
  @Matches(/^\d{1,12}(\.\d{1,3})?$/)
  amount: string;

  // gateway: send it back to the card now. by_hand: it was already given back.
  @IsIn(['gateway', 'by_hand'])
  how: 'gateway' | 'by_hand';

  @ValidateIf((d: GiveMoneyBackDto) => d.how === 'by_hand')
  @IsString()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @MinLength(3, { message: 'Write a short note about how it was given back' })
  @MaxLength(500)
  note?: string;
}

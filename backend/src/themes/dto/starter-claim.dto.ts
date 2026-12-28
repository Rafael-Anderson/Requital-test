import { IsIn, IsString, MaxLength } from 'class-validator';
import type { ClaimAnswer } from '../starter-claims';

export class StarterClaimDto {
  // The id of the part of the theme that says it.
  @IsString()
  @MaxLength(100)
  part!: string;

  @IsIn(['remove', 'keep'])
  answer!: ClaimAnswer;
}

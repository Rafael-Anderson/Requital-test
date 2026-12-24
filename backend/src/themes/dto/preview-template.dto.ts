import { IsIn, IsObject, IsOptional, IsString } from 'class-validator';
import { TEMPLATE_KEYS } from '../templates';

export class PreviewTemplateDto {
  @IsString()
  @IsIn(TEMPLATE_KEYS as unknown as string[])
  template!: string;

  // The editor's current state, checked in the service like a saved draft is.
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;
}

import {
  IsBoolean,
  IsIn,
  IsOptional,
  Matches,
  ValidateIf,
} from 'class-validator';
import {
  TEMPLATE_LANGUAGE_PATTERN,
  TEMPLATE_NAME_PATTERN,
} from '../order-confirmation-template';

// "Send order confirmation on WhatsApp": the toggle and the template(s).
// A null name / language goes back to the default (order_confirmation / en);
// the Arabic pair is optional (null = none).
export class OrderConfirmationSettingsDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Matches(TEMPLATE_NAME_PATTERN, {
    message: 'Template name: lowercase letters, digits and underscores only',
  })
  templateName?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Matches(TEMPLATE_LANGUAGE_PATTERN, {
    message: 'Language: a WhatsApp language code such as en, en_US or ar',
  })
  templateLanguage?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Matches(TEMPLATE_NAME_PATTERN, {
    message:
      'Arabic template name: lowercase letters, digits and underscores only',
  })
  templateNameAr?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Matches(TEMPLATE_LANGUAGE_PATTERN, {
    message: 'Arabic language: a WhatsApp language code such as ar',
  })
  templateLanguageAr?: string | null;
}

export class SendTestConfirmationDto {
  @Matches(/^[+0-9 ()-]{6,24}$/, { message: 'Enter a valid phone number' })
  phoneNumber!: string;

  @IsOptional()
  @IsIn(['en', 'ar'])
  language?: 'en' | 'ar';
}

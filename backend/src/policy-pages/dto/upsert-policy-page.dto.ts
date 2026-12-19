import { IsOptional, IsString, MaxLength } from 'class-validator';

// content is rich-text HTML from the shared RichTextEditor (same
// contentEditable-sourced HTML as product descriptions) — no separate
// sanitization here, matching the existing convention (product.description
// is saved the same way, trusted merchant-authored content rendered only to
// that merchant's own shoppers, not user-generated content from strangers).
export class UpsertPolicyPageDto {
  @IsString()
  content!: string;

  // Search engine listing; omitted = unchanged, blank or null = cleared.
  @IsOptional()
  @IsString()
  @MaxLength(255)
  metaTitle?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  metaDescription?: string | null;
}

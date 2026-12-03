import type { ComponentType } from "react";
import type { SectionSettings, ThemeBlock, ThemeSection, ThemeSectionType } from "@/lib/theme-config-types";
import { resolveSectionMotion } from "@/lib/section-motion";
import SectionWrapper from "./SectionWrapper";
import ScrollAnimatedWrapper from "./ScrollAnimatedWrapper";
import AnnouncementBarSectionThemed from "./AnnouncementBarSectionThemed";
import HeroSection from "./HeroSection";
import FeaturedCollectionsSection from "./FeaturedCollectionsSection";
import ProductGridSection from "./ProductGridSection";
import TestimonialsSection from "./TestimonialsSection";
import RichTextSection from "./RichTextSection";
import ImageTextSection from "./ImageTextSection";
import NewsletterSection from "./NewsletterSection";
import BrandsSection from "./BrandsSection";
import ProductTabsSection from "./ProductTabsSection";
import TrustBarSection from "./TrustBarSection";
import { PageHeadingContext, pageHeadingSectionId } from "@/lib/page-heading";

export interface SectionComponentProps {
  sectionId: string;
  settings: SectionSettings;
  blocks: ThemeBlock[];
}

const SECTION_COMPONENTS: Record<ThemeSectionType, ComponentType<SectionComponentProps>> = {
  announcement_bar: AnnouncementBarSectionThemed,
  hero: HeroSection,
  featured_collections: FeaturedCollectionsSection,
  product_grid: ProductGridSection,
  testimonials: TestimonialsSection,
  rich_text: RichTextSection,
  image_text: ImageTextSection,
  newsletter: NewsletterSection,
  brands: BrandsSection,
  product_tabs: ProductTabsSection,
  trust_bar: TrustBarSection,
};

// Homepage body only (see the plan's scope decision) — Header/Footer are
// separate global-chrome components (ThemeDrivenHeader/ThemeDrivenFooter),
// not rendered here.
export default function SectionRenderer({ sections }: { sections: ThemeSection[] }) {
  const visible = [...sections].filter((s) => s.visible).sort((a, b) => a.order - b.order);
  const headingSectionId = pageHeadingSectionId(sections);

  return (
    <PageHeadingContext.Provider value={headingSectionId}>
      {visible.map((section) => {
        const Component = SECTION_COMPONENTS[section.type];
        return (
          <ScrollAnimatedWrapper key={section.id} motion={resolveSectionMotion(section.settings)}>
            <SectionWrapper sectionId={section.id} settings={section.settings}>
              <Component sectionId={section.id} settings={section.settings} blocks={section.blocks} />
            </SectionWrapper>
          </ScrollAnimatedWrapper>
        );
      })}
    </PageHeadingContext.Provider>
  );
}

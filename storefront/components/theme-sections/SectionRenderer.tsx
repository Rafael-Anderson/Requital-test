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
import { aboveFoldSectionCount, visibleSections } from "@/lib/home-section-queries";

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
  const visible = visibleSections(sections);
  const headingSectionId = pageHeadingSectionId(sections);
  // The first screen renders without an entrance animation (see
  // aboveFoldSectionCount): its content, the hero image included, is visible in
  // the server HTML instead of waiting for a script. Below the fold unchanged.
  const staticCount = aboveFoldSectionCount(sections);

  return (
    <PageHeadingContext.Provider value={headingSectionId}>
      {visible.map((section, index) => {
        const Component = SECTION_COMPONENTS[section.type];
        const motion = resolveSectionMotion(section.settings);
        return (
          <ScrollAnimatedWrapper key={section.id} motion={index < staticCount ? { ...motion, entrance: "none" } : motion}>
            <SectionWrapper sectionId={section.id} settings={section.settings}>
              <Component sectionId={section.id} settings={section.settings} blocks={section.blocks} />
            </SectionWrapper>
          </ScrollAnimatedWrapper>
        );
      })}
    </PageHeadingContext.Provider>
  );
}

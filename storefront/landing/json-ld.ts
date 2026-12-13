// Structured data for the requital.io landing page: the company, the product
// and the FAQ, all from copy.en.ts so the markup and the page never disagree.
// No price, rating or review: none is published (docs/landing/facts.md).
import { SITE_URL, SUPPORT_EMAIL, copy } from "./copy.en";

export function landingJsonLd() {
  return [
    {
      "@context": "https://schema.org",
      "@type": "Organization",
      name: "Requital",
      url: SITE_URL,
      logo: `${SITE_URL}/landing-assets/requital-icon-512.png`,
      email: SUPPORT_EMAIL,
      address: { "@type": "PostalAddress", addressLocality: "Dubai", addressCountry: "AE" },
    },
    {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: "Requital",
      url: SITE_URL,
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web",
      description: copy.meta.description,
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: copy.faq.items.map((f) => ({
        "@type": "Question",
        name: f.q,
        acceptedAnswer: { "@type": "Answer", text: f.a },
      })),
    },
  ];
}

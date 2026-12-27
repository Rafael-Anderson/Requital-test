import type { PolicyPageType } from "./types";

export interface PolicyFacts {
  name: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  country?: string | null;
}

const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const p = (text: string) => `<p>${text}</p>`;
const h = (text: string) => `<h2>${text}</h2>`;
const list = (items: string[]) => `<ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul>`;

// A first text for each policy, so an owner edits instead of facing an empty box. It is put in
// the editor and never saved or shown to a customer by itself. It says only what every shop on
// Requital does, or what the owner is asked to check: no numbers, no delivery promise, no claim.
export function draftPolicy(type: PolicyPageType, facts: PolicyFacts): string {
  const shop = esc(facts.name.trim() || "our shop");
  const ways = [facts.email && `by email at ${esc(facts.email)}`, facts.phone && `by phone on ${esc(facts.phone)}`].filter(Boolean);
  const contact = h("Contact us") + p(`${ways.length ? `You can reach ${shop} ${ways.join(" or ")}.` : `You can reach ${shop} through the contact details on this website.`}${facts.address ? ` Our address is ${esc(facts.address)}.` : ""}`);

  switch (type) {
    case "TERMS":
      return (
        p(`These terms apply when you order from ${shop}. By placing an order you agree to them.`) +
        h("Orders") +
        p("Your order is confirmed when you receive a confirmation from us. If something you ordered is not available, we contact you before we change or cancel it.") +
        h("Prices and payment") +
        p("The price, the delivery fee and any tax are shown before you pay. You can pay with the methods shown at checkout.") +
        h("Fresh flowers") +
        p("Flowers are natural and change with the season. Colours and shapes can differ a little from the photo. If a flower is not available, we may use a similar one of the same value.") +
        h("Delivery") +
        p("Please give us the right name, address and phone number of the person receiving the order. We cannot be responsible for a delay caused by wrong details or by nobody being there.") +
        h("Law") +
        p(`${facts.country ? `These terms follow the laws of ${/^United/.test(facts.country) ? "the " : ""}${esc(facts.country)}.` : "These terms follow the laws of the country our shop is in."}`) +
        contact
      );
    case "PRIVACY":
      return (
        p(`This page explains what ${shop} does with your details.`) +
        h("What we collect") +
        list(["Your name, email address and phone number", "The name, phone number and address of the person receiving your order", "What you ordered, and any message or note you add"]) +
        h("What we use it for") +
        p("To prepare and deliver your order, to answer you and to keep the records the law asks for. We send you offers only if you agreed to receive them, and you can stop them at any time.") +
        h("Who sees it") +
        p("The people who prepare and deliver your order, the company that handles your payment and the company that runs our online shop. We do not sell your details.") +
        h("Someone else's details") +
        p("If you send a gift, we use the receiver's details only to deliver it.") +
        h("Your choices") +
        p("You can ask us what we keep about you, and ask us to correct or delete it.") +
        contact
      );
    case "REFUND":
      return (
        h("If something is wrong") +
        p("Please contact us on the day you receive your order, with your order number and a photo. We look at it and tell you whether we can replace it or give your money back.") +
        h("Fresh flowers and personal items") +
        p("Because flowers do not keep, and personal items are made for you, we cannot take them back if you change your mind.") +
        h("Changing or cancelling") +
        p("Tell us as early as you can. We can change or cancel an order as long as we have not started preparing it.") +
        h("How refunds are paid") +
        p("We refund you the same way you paid, or another way we agree with you. How long it takes to arrive depends on your bank.") +
        contact
      );
    case "PAYMENT":
      return (
        p("The ways to pay are shown at checkout, before you place your order.") +
        h("Card payments") +
        p("If you pay online, a payment company handles your card. We never see or keep your full card number.") +
        h("Paying when you receive it") +
        p("If you choose to pay on delivery or on pickup, please have the amount ready.") +
        contact
      );
    case "SHIPPING":
      return (
        p("The areas we deliver to and the fee for each one are shown at checkout, before you pay.") +
        h("Date and time") +
        p("You choose a date and a time from those we have free. Traffic and weather can cause a delay; if we expect one, we contact you.") +
        h("If nobody is there") +
        p("We call the person receiving the order. If we cannot reach anyone, we contact you to agree what to do.") +
        h("Collecting your order") +
        p("If collecting is offered, you choose it at checkout and we tell you when your order is ready.") +
        contact
      );
  }
}

"use client";

import { createContext, Fragment, useContext, type ReactNode } from "react";
import type { Language } from "./address";
import { say, type Say } from "./text";

export { msg, tn, slotText, comma, localeFor, isolate, inEnglish, type Say } from "./text";
export type { Language } from "./address";

const LanguageContext = createContext<Language>("en");
export const LanguageProvider = LanguageContext.Provider;

export const useLanguage = (): Language => useContext(LanguageContext);
export const useT = (): Say => say(useLanguage());

// A sentence with a link or bold words in it: rich(t("Read our {link}."), { link: <a/> }).
export function rich(text: string, parts: Record<string, ReactNode>): ReactNode {
  return text.split(/(\{\w+\})/).map((piece, i) => {
    const name = /^\{(\w+)\}$/.exec(piece)?.[1];
    return <Fragment key={i}>{name && name in parts ? parts[name] : piece}</Fragment>;
  });
}

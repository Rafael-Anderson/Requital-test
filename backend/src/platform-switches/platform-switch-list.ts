// Every switch for the whole platform. All are off until a platform admin turns them on,
// and a name that is not in this list does not exist.
export const PLATFORM_SWITCHES = {
  arabic_texts_approved: {
    title: 'Arabic shopper texts approved',
    description:
      'Turn this on after a native speaker has approved the Arabic for buttons, checkout and emails. Until then no shop can turn Arabic on, except a shop with the "arabic_early_access" feature. Turning it off again does not change shops that already sell in Arabic.',
  },
  // Set only through Platform admin > Billing, which checks the keys and prices first.
  merchant_billing: {
    title: 'Charge merchants',
    description:
      'Plans, trials and payments for shops. Change it in Platform admin > Billing.',
  },
} as const;

export type PlatformSwitch = keyof typeof PLATFORM_SWITCHES;

export const PLATFORM_SWITCH_NAMES = Object.keys(
  PLATFORM_SWITCHES,
) as PlatformSwitch[];

export const isPlatformSwitch = (name: string): name is PlatformSwitch =>
  (PLATFORM_SWITCH_NAMES as string[]).includes(name);

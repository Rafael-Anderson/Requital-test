import Explain from "@/components/phone/Explain";

// The accountant's words, once, in plain ones.
const WORDS: [string, string][] = [
  ["Account", "A box with a name and a number. Every amount lies in one of them: Bank, Stock, Rent."],
  ["Entry", "One thing that happened, such as a sale or a bill, and what it did to the accounts."],
  ["Debit and credit", "The two sides of an entry. Both always come to the same sum. More money in the bank is a debit, a sale is a credit."],
  ["Balance", "What is in an account at the end of a day."],
  ["Turn round", "An entry is never changed or deleted. A mistake gets a second entry the other way round."],
];
export default function Words() {
  return (
    <Explain title="What do these words mean?" className="mt-6">
      <dl className="grid gap-x-8 gap-y-3 pt-1 text-sm md:grid-cols-2">
        {WORDS.map(([w, t]) => (
          <div key={w}>
            <dt className="font-semibold text-text-primary dark:text-zinc-100">{w}</dt>
            <dd className="text-text-muted dark:text-zinc-400">{t}</dd>
          </div>
        ))}
      </dl>
    </Explain>
  );
}

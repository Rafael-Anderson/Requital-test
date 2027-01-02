"use client";

import { useState } from "react";
import Link from "next/link";
import { Pencil, Plus } from "lucide-react";
import { books, TYPE_LABELS, type Account, type AccountType } from "@/lib/books";
import { dayText } from "@/lib/buying";
import { formatAmount } from "@/lib/money";
import { useAuth } from "@/lib/auth-context";
import { useBooks } from "@/lib/useBooks";
import { useLoad } from "@/lib/useBuying";
import Button from "@/components/ui/Button";
import Checkbox from "@/components/ui/Checkbox";
import Input from "@/components/ui/Input";
import LoadFailed from "@/components/ui/LoadFailed";
import Select from "@/components/ui/Select";
import { TableSkeleton } from "@/components/ui/Skeleton";
import CreateButton from "@/components/phone/CreateButton";
import FormModal, { need } from "@/components/money/FormModal";
import Words from "@/components/money/Words";
import Frame, { Chip, smallText } from "@/components/money/parts";

const TYPES = Object.keys(TYPE_LABELS) as AccountType[];

export default function AccountsPage() {
  const { user } = useAuth();
  const { state } = useBooks();
  const admin = user?.role === "admin";
  const [to, setTo] = useState(state.today);
  const [empty, setEmpty] = useState(false);
  const [editing, setEditing] = useState<Account | "new" | null>(null);
  const { data, error, reload } = useLoad(() => books.accounts({ to }), to);
  const shown = (a: Account) => Number(a.balance) !== 0 || empty;
  const cell = (n: number) => (n > 0 ? formatAmount(n, data!.currency) : "");
  return (
    <Frame
      title="Accounts"
      actions={
        admin && (
          <CreateButton label="New account" onClick={() => setEditing("new")}>
            <Button variant="primary" onClick={() => setEditing("new")}>
              <Plus className="size-4" />
              New account
            </Button>
          </CreateButton>
        )
      }
    >
      <div className="mb-4 flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="w-44">
          <Input label="At the end of" type="date" value={to} min={state.startDate ?? undefined} max={state.today} onChange={(e) => e.target.value && setTo(e.target.value)} />
        </div>
        <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm max-md:min-h-11">
          <Checkbox checked={empty} onChange={() => setEmpty(!empty)} />
          Show empty accounts too
        </label>
      </div>
      {!data ? (
        error ? <LoadFailed what="the accounts" onRetry={reload} /> : <TableSkeleton rows={10} cols={3} />
      ) : (
        <div className="overflow-hidden rounded-[18px] border border-border bg-surface dark:border-white/10 dark:bg-zinc-900">
          <table className="w-full table-fixed text-sm">
            <caption className="sr-only">Every account and its balance on {dayText(to)}</caption>
            <thead>
              <tr className="text-[13px] text-text-muted dark:text-zinc-400">
                <th className="px-4 py-2.5 text-start font-semibold">Account</th>
                <th className="w-[5.75rem] px-1 py-2.5 md:px-2 text-end font-semibold md:w-36">Debit</th>
                <th className="w-[6.5rem] px-4 py-2.5 max-md:ps-1 text-end font-semibold md:w-36">Credit</th>
                {admin && <th className="w-12 max-md:hidden" aria-label="Change" />}
              </tr>
            </thead>
            {TYPES.map((t) => {
              const mine = data.items.filter((a) => a.type === t && shown(a));
              return (
                mine.length > 0 && (
                  <tbody key={t}>
                    <tr className="border-t border-border bg-page dark:border-white/10 dark:bg-white/5">
                      <th scope="colgroup" colSpan={3} className="px-4 py-2 text-start">
                        <span className="font-bold text-text-primary dark:text-zinc-50">{TYPE_LABELS[t].label}</span> <span className={`font-normal ${smallText}`}>{TYPE_LABELS[t].why}</span>
                      </th>
                      {admin && <td className="max-md:hidden" />}
                    </tr>
                    {mine.map((a) => (
                      <tr key={a.id} className="border-t border-border-light dark:border-white/10">
                        <td className="ps-4 pe-1">
                          {admin && (
                            <button type="button" onClick={() => setEditing(a)} className="flex min-h-11 w-full flex-wrap items-center gap-x-2 py-1 text-start md:hidden">
                              <AccountName account={a} />
                            </button>
                          )}
                          <Link href={`/money/entries?account=${a.id}`} className={`min-h-11 flex-wrap items-center gap-x-2 py-1 hover:underline ${admin ? "hidden md:flex" : "flex"}`}>
                            <AccountName account={a} />
                          </Link>
                        </td>
                        <td className="px-1 text-end tabular-nums md:px-2">{cell(Number(a.balance))}</td>
                        <td className="ps-1 pe-4 text-end tabular-nums">{cell(-Number(a.balance))}</td>
                        {admin && (
                          <td className="pe-2 max-md:hidden">
                            <button type="button" onClick={() => setEditing(a)} aria-label={`Change ${a.name}`} className="flex size-9 cursor-pointer items-center justify-center rounded-lg text-text-muted hover:bg-page dark:hover:bg-white/10">
                              <Pencil className="size-4" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                )
              );
            })}
            <tfoot>
              <tr className="border-t-2 border-border font-bold text-text-primary dark:border-white/15 dark:text-zinc-50">
                <td className="px-4 py-3">Together</td>
                <td className="px-1 py-3 text-end md:px-2 tabular-nums">{formatAmount(data.debit, data.currency)}</td>
                <td className="py-3 ps-1 pe-4 text-end tabular-nums">{formatAmount(data.credit, data.currency)}</td>
                {admin && <td className="max-md:hidden" />}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {data && <p className={`mt-2 ${smallText}`}>All amounts in {data.currency}. Accountants call this list a trial balance.</p>}
      <Words />
      {editing && <AccountModal account={editing === "new" ? null : editing} onClose={() => setEditing(null)} onDone={reload} />}
    </Frame>
  );
}

const AccountName = ({ account: a }: { account: Account }) => (
  <>
    <span className="text-text-muted dark:text-zinc-400">{a.code}</span>
    <span className="min-w-0 break-words font-medium text-text-primary dark:text-zinc-100">{a.name}</span>
    {a.archived && <Chip tone="quiet">Put away</Chip>}
  </>
);

function AccountModal({ account: a, onClose, onDone }: { account: Account | null; onClose: () => void; onDone: () => void }) {
  const [code, setCode] = useState(a?.code ?? "");
  const [name, setName] = useState(a?.name ?? "");
  const [type, setType] = useState<AccountType>("cost");
  const [archived, setArchived] = useState(a?.archived ?? false);
  const ours = Boolean(a && (a.role || a.category));
  return (
    <FormModal
      size="sm"
      title={a ? "Change account" : "New account"}
      saveLabel="Save"
      onClose={onClose}
      onDone={onDone}
      save={async () => {
        need(code.trim() && name.trim(), "Enter a code and a name.");
        await (a ? books.saveAccount(a.id, { code: code.trim(), name: name.trim(), archived }) : books.addAccount({ code: code.trim(), name: name.trim(), type }));
        return "Account saved";
      }}
    >
      {a && (
        <Link href={`/money/entries?account=${a.id}`} className="flex min-h-11 items-center text-[15px] font-semibold text-accent-text md:hidden dark:text-brand-mint">
          See its entries
        </Link>
      )}
      <Input label="Code" value={code} maxLength={10} onChange={(e) => setCode(e.target.value)} />
      <Input label="Name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      {!a && (
        <Select label="What kind" value={type} onChange={(e) => setType(e.target.value as AccountType)}>
          {TYPES.map((t) => (
            <option key={t} value={t}>
              {TYPE_LABELS[t].label}
            </option>
          ))}
        </Select>
      )}
      {a && !ours && (
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
          <Checkbox checked={archived} onChange={() => setArchived(!archived)} />
          Put away: nobody can choose it any more
        </label>
      )}
      {ours && <p className={smallText}>Requital writes to this account by itself. You can change its code and name.</p>}
    </FormModal>
  );
}

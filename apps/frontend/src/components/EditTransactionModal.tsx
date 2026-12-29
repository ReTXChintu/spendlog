import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatMoney, formatShortDate } from "../lib/format";
import {
  Account,
  CardCredit,
  CardStatus,
  Category,
  Contact,
  ContactList,
  FamilyMember,
  FamilyShare,
  FamilySpend,
  FixedCommitment,
  Group,
  GroupDetail,
  Loan,
  MerchantPreset,
  PEOPLE_CATEGORY_NAME,
  PersonShare,
  RepeatSuggestion,
  Transaction,
  TransactionType,
  accountLabel,
  categoriesFor,
  groupIdOf,
  groupOf,
  groupShareOf,
} from "../types";
import { Icon } from "./Icon";
import { creditWarning } from "./CardStrip";
import { FamilyMemberModal } from "./FamilyMemberModal";
import { evenShares, toMinor } from "./PeoplePicker";
import { RawMessageModal } from "./RawMessageModal";
import { AccountSelect, fromPickerValue, pickerValueName, toPickerValue } from "./transaction-editor/AccountSelect";
import { Kind, initialKind, kindAfterTypeChange, kindsFor, looksRaw } from "./transaction-editor/kinds";
import { MerchantField } from "./transaction-editor/MerchantField";
import { SettlePanel } from "./transaction-editor/SettlePanel";
import { useExtras } from "./transaction-editor/Extras";
import { ShareChooser, ShareMode, shareModeOf, shareWithFor } from "./transaction-editor/ShareChooser";
import { SplitPanel } from "./transaction-editor/SplitPanel";
import { loadRewards } from "../lib/rewards";
import { usePaidFor } from "./transaction-editor/PaidFor";
import { SplitDraft, computeSplit, initialSplitDraft } from "./transaction-editor/split";
import "../styles/edit-transaction.css";
import "../styles/family.css";

/**
 * The date and time pickers work in IST, not the browser's timezone.
 *
 * Typing "11 Sep, 7:21pm" has to mean that in India however the laptop is
 * set, or editing a transaction abroad would silently move it.
 */
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/** Splits an ISO instant into the two values the date/time inputs want. */
function toIstParts(iso: string): { date: string; time: string } {
  const shifted = new Date(new Date(iso).getTime() + IST_OFFSET_MS).toISOString();
  return { date: shifted.slice(0, 10), time: shifted.slice(11, 16) };
}

function fromIstParts(date: string, time: string): string {
  return new Date(`${date}T${time}:00.000+05:30`).toISOString();
}

/** Paise as a box's text: "500", or "333.33" when there are paise. */
function rupeesOf(minor: number): string {
  return minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2);
}

/** "Mother", "Mother & Father", "Mother, Father & Son". */
function namesList(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
}

/** Why the last payment is thought to be like this one, in words. */
const SUGGEST_REASONS: Record<NonNullable<RepeatSuggestion["because"]>, string> = {
  upi: "Same UPI ID as",
  fixed_cost: "Same fixed cost as",
  payee: "Same payee as",
  metal_sip: "Due on your gold SIP, like",
  amount: "Same amount, from the same account, as",
};

/** How many categories a typed merchant offers at once. */
const CATEGORY_CHIPS_SHOWN = 6;

/** The system category transfers between own accounts are filed under. */
const TRANSFERS_CATEGORY_NAME = "Transfers";

/** Kinds a one-off / keep-out-of-savings flag means something on. */
const SPECIAL_KINDS: Record<TransactionType, Kind[]> = {
  DEBIT: ["normal", "split", "loan"],
  CREDIT: ["normal", "split"],
};
/** Kinds a payment can also be a fixed monthly cost on - rent split with a flatmate, say. */
const FIXED_KINDS: Kind[] = ["normal", "split", "loan"];

/**
 * Full manual edit. Parsing gets most of a message right but not all of it,
 * and a wrong amount or direction is worse than none — so every field a
 * person might need to correct is editable here, including creating a
 * transaction that no message ever produced (cash).
 *
 * A side panel beside the ledger (design-system.md §7.7) rather than a
 * modal: the amount and direction lead, then "what kind of transaction is
 * this?" with only the chosen kind's own questions, then the details, and
 * links to the original message and the less common actions. On a narrow
 * screen the same panel floats over the list.
 */
export function EditTransactionModal({
  transaction,
  categories,
  accounts,
  onSaved,
  onDeleted,
  onClose,
  onConvertToEmi,
  onMarkRefund,
}: {
  /** null means "create a new one". */
  transaction: Transaction | null;
  categories: Category[];
  accounts: Account[];
  onSaved: (saved: Transaction) => void;
  onDeleted?: (id: string) => void;
  onClose: () => void;
  /** Opens the EMI form for this purchase. */
  onConvertToEmi?: (transaction: Transaction) => void;
  /** Opens the refund picker for this credit (also links an earmark's purchases). */
  onMarkRefund?: (transaction: Transaction) => void;
}) {
  const isNew = transaction === null;
  const initial = transaction ? toIstParts(transaction.occurredAt) : toIstParts(new Date().toISOString());
  const cashAccount =
    accounts.find((account) => account.accountType === "CASH" && account.isActive) ??
    accounts.find((account) => account.accountType === "CASH");
  // Named apart from `cards`, which is the card *statuses* the limit
  // warning reads, not the accounts a bill can be paid against.
  const cardAccounts = accounts.filter(
    (account) => account.accountType === "CARD" && (account.isActive || account.id === transaction?.cardPaymentFor)
  );

  // Whole rupees read as "10000", not "10000.00"; paise are kept when there are some.
  const [amount, setAmount] = useState(
    transaction
      ? transaction.amountMinor % 100 === 0
        ? String(transaction.amountMinor / 100)
        : (transaction.amountMinor / 100).toFixed(2)
      : ""
  );
  const [type, setType] = useState<TransactionType>(transaction?.type ?? "DEBIT");
  const [kind, setKind] = useState<Kind>(() => initialKind(transaction));
  const [merchant, setMerchant] = useState(transaction?.merchant ?? "");
  // Whether the merchant was typed (or picked) in this edit: a transfer
  // may rename a bank's UPI handle, never something a person wrote.
  const [merchantTouched, setMerchantTouched] = useState(false);
  const [autoMerchant, setAutoMerchant] = useState<string | null>(null);
  const [note, setNote] = useState(transaction?.note ?? "");
  const [categoryId, setCategoryId] = useState(transaction?.category?.id ?? "");
  const [account, setAccount] = useState(toPickerValue(transaction?.account?.id, cashAccount));
  const [otherAccount, setOtherAccount] = useState(
    transaction?.transferAccountId ? toPickerValue(transaction.transferAccountId, cashAccount) : ""
  );
  const [date, setDate] = useState(initial.date);
  const [time, setTime] = useState(initial.time);

  const [isSpecial, setIsSpecial] = useState(transaction?.isSpecial ?? false);
  const [cardPaymentFor, setCardPaymentFor] = useState(transaction?.cardPaymentFor ?? "");
  // What was knocked off a card bill payment, and the payments the cards
  // received around it that it could be the other side of.
  const [cardDiscount, setCardDiscount] = useState(
    transaction?.cardDiscountMinor ? (transaction.cardDiscountMinor / 100).toFixed(2) : ""
  );
  const [cardCredits, setCardCredits] = useState<CardCredit[]>([]);
  const cardDiscountMinor = Math.round(Number.parseFloat(cardDiscount.replace(/,/g, "") || "0") * 100);
  const [fixedOn, setFixedOn] = useState(!!transaction?.commitmentId);
  const [commitmentId, setCommitmentId] = useState(transaction?.commitmentId ?? "");
  // How much of it went to each loan: one payment can repay several.
  const [loanParts, setLoanParts] = useState<Record<string, string>>(() => {
    const splits = transaction?.loanSplits?.length
      ? transaction.loanSplits
      : transaction?.loanId
        ? [{ loanId: transaction.loanId, amountMinor: transaction.amountMinor }]
        : [];
    return Object.fromEntries(splits.map((split) => [split.loanId, (split.amountMinor / 100).toString()]));
  });
  // For a gift: who it was for. Real spending; this is only who.
  const [giftForId, setGiftForId] = useState(transaction?.giftForContactId ?? "");
  // Who in the family it was for, and how much of it each. Nobody owes
  // anything: it is still the user's spending, this is only where it went.
  const [familyIds, setFamilyIds] = useState<string[]>(() => (transaction?.forFamily ?? []).map((part) => part.memberId));
  // Amounts as typed; null splits the payment equally between whoever is ticked.
  const [familyAmounts, setFamilyAmounts] = useState<Record<string, string> | null>(() =>
    transaction?.forFamily?.length
      ? Object.fromEntries(transaction.forFamily.map((part) => [part.memberId, rupeesOf(part.amountMinor)]))
      : null
  );
  const [familyMembers, setFamilyMembers] = useState<FamilyMember[] | null>(null);
  const [addingMember, setAddingMember] = useState(false);
  // What the last payment like this one was, offered (never applied) on open.
  const [suggestion, setSuggestion] = useState<RepeatSuggestion | null>(null);
  // The categories payments to a name like the one being typed were filed under.
  const [typedName, setTypedName] = useState(false);
  const [categoryHistory, setCategoryHistory] = useState<{ categoryId: string; count: number }[]>([]);
  const [splitDraft, setSplitDraft] = useState<SplitDraft>(() => initialSplitDraft(transaction));
  const [settlePeople, setSettlePeople] = useState<PersonShare[]>(
    transaction?.isSettlement ? transaction.people ?? [] : []
  );
  // A payment goes into a group only when it is put there - here, or from
  // the group itself. In one, it is everyone's equally unless it says
  // otherwise: just mine, or a chosen few.
  const { user } = useAuth();
  const myUserId = transaction?.userId ?? user?.id ?? null;
  const originalGroupId = groupIdOf(transaction);
  const [groupId, setGroupId] = useState(originalGroupId ?? "");
  const [shareMode, setShareMode] = useState<ShareMode>(() => shareModeOf(groupShareOf(transaction), myUserId));
  const [shareChosen, setShareChosen] = useState<string[]>(() => groupShareOf(transaction) ?? []);
  const [activeGroups, setActiveGroups] = useState<Group[] | null>(null);
  const [groupDetail, setGroupDetail] = useState<GroupDetail | null>(null);
  // A payment someone else made: no account of the user's moved, and it
  // lives in its group.
  const offLedger = !!transaction?.offLedger;
  const paidByName = transaction?.paidByContact?.name ?? "someone else";

  const [commitments, setCommitments] = useState<FixedCommitment[]>([]);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [presets, setPresets] = useState<MerchantPreset[]>([]);
  const [cards, setCards] = useState<CardStatus[]>([]);
  const [contacts, setContacts] = useState<Contact[] | null>(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [rawOpen, setRawOpen] = useState(false);

  // More than one message means this row was merged, whether automatically
  // or by hand — and either can be wrong, so both can be taken apart.
  const mergedCount = transaction?.sources.length ?? 0;

  const totalMinor = Math.max(0, Math.round(Number.parseFloat(amount || "0") * 100) || 0);
  const splitResult = computeSplit(splitDraft, totalMinor);
  // Paid for someone is lending, kept apart only by what it is called.
  const isLendKind = kind === "lent" || kind === "paidFor";
  const isSplitKind = kind === "split" || isLendKind;
  const specialApplies = SPECIAL_KINDS[type].includes(kind);
  const fixedApplies = type === "DEBIT" && FIXED_KINDS.includes(kind);
  // The month it counts against, the subscription it renewed, what it was
  // invested in, and what money paid back was for - as the app has them.
  const extras = useExtras({
    transaction,
    type,
    kind,
    totalMinor,
    day: date,
    settlePeople,
    rename: pickName,
    chooseKind,
  });
  // Made in this sitting but something after it failed (a bill that
  // wouldn't attach): saving again changes it rather than making another.
  const [created, setCreated] = useState<Transaction | null>(null);
  const savedOrCreatedId = transaction?.id ?? created?.id ?? null;
  // "Paid for": what it bought, and the bills it came with.
  const paidFor = usePaidFor({
    transaction,
    savedId: savedOrCreatedId,
    type,
    kind,
    totalMinor,
    merchant,
    onUseMerchant: typeMerchant,
  });

  const peopleCategoryId = categories.find((category) => category.name === PEOPLE_CATEGORY_NAME)?.id ?? null;
  const transfersCategoryId =
    categories.find((category) => category.isSystem && category.name === TRANSFERS_CATEGORY_NAME)?.id ??
    categories.find((category) => category.name === TRANSFERS_CATEGORY_NAME)?.id ??
    null;

  // Escape closes (unless the original message is open on top, which
  // closes itself); Ctrl/Cmd+Enter saves from anywhere. Plain Enter does
  // nothing, so finishing the amount never files a half-done form.
  const saveRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      // A dialog on top closes itself, and its Enter is its own.
      if (rawOpen || addingMember) return;
      if (event.key === "Escape") onClose();
      else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        saveRef.current();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose, rawOpen, addingMember]);

  useEffect(() => {
    api
      .get<MerchantPreset[]>("/merchant-presets")
      .then(setPresets)
      .catch(() => setPresets([]));
    api
      .get<CardStatus[]>("/cards")
      .then(setCards)
      .catch(() => setCards([]));
    api
      .get<FixedCommitment[]>("/budget/commitments")
      .then(setCommitments)
      .catch(() => setCommitments([]));
    api
      .get<Loan[]>("/loans")
      // Active ones to pick from, plus whichever this payment already
      // claims - a closed loan should not vanish from its own dropdown.
      .then((all) =>
        setLoans(all.filter((loan) => loan.status === "ACTIVE" || loan.id === transaction?.loanId))
      )
      .catch(() => setLoans([]));
    api
      .get<ContactList>("/contacts")
      .then((list) => setContacts(list.contacts))
      .catch(() => setContacts([]));
    api
      .get<Group[]>("/groups/active")
      .then(setActiveGroups)
      .catch(() => setActiveGroups([]));
    api
      .get<FamilySpend>("/family-members")
      .then((family) => setFamilyMembers(family.members))
      .catch(() => setFamilyMembers([]));
  }, []);

  const savedId = transaction?.id;

  // Like last time: the same UPI ID or QR, fixed cost, payee or amount.
  // Only ever offered - the person says yes.
  useEffect(() => {
    if (!savedId) return;
    let live = true;
    api
      .get<RepeatSuggestion>(`/transactions/${savedId}/suggest`)
      .then((found) => live && setSuggestion(found.because ? found : null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [savedId]);

  // The categories a typed merchant was filed under before, once typing
  // pauses. Not for the name it opened with: that one is already filed.
  const typedMerchant = merchant.trim();
  useEffect(() => {
    if (!typedName || typedMerchant.length < 2) {
      setCategoryHistory([]);
      return;
    }
    let live = true;
    const timer = window.setTimeout(() => {
      api
        .get<{ categories: { categoryId: string; count: number }[] }>(
          `/transactions/categories-for?q=${encodeURIComponent(typedMerchant)}`
        )
        .then((found) => live && setCategoryHistory(found.categories))
        .catch(() => live && setCategoryHistory([]));
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [typedName, typedMerchant]);

  // The card payments it could have been, asked for once it is a card bill.
  useEffect(() => {
    if (kind !== "cardBill" || !savedId) return;
    let live = true;
    api
      .get<{ credits: CardCredit[] }>(`/transactions/${savedId}/card-credits`)
      .then((found) => live && setCardCredits(found.credits))
      .catch(() => live && setCardCredits([]));
    return () => {
      live = false;
    };
  }, [kind, savedId]);

  // Who is in the picked group, for "Choose who".
  useEffect(() => {
    setGroupDetail(null);
    if (!groupId) return;
    let live = true;
    api
      .get<GroupDetail>(`/groups/${groupId}`)
      .then((detail) => live && setGroupDetail(detail))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [groupId]);

  /* ---------- merchant ---------- */

  function typeMerchant(value: string) {
    setMerchant(value);
    setMerchantTouched(true);
    setTypedName(true);
  }

  /** A pick names the payment: always, over a name typed before it. */
  function pickName(name: string | null, categoryName: string | null) {
    if (name !== null) {
      setMerchant(name);
      setMerchantTouched(false);
    }
    if (categoryName) {
      const match = categories.find((category) => category.name === categoryName);
      if (match) setCategoryId(match.id);
    }
  }

  /** Fills the name and its usual category in one go. */
  function applyPreset(preset: MerchantPreset) {
    setMerchant(preset.merchant);
    setMerchantTouched(true);
    if (preset.categoryId) changeCategory(preset.categoryId, preset.merchant);
    // Ordering only: a shortcut must not wait on a round trip.
    api.post(`/merchant-presets/${preset.id}/used`).catch(() => undefined);
  }

  /**
   * A person picked as the merchant: the money went to them, or came from
   * them - lent, or paid back, all of it theirs. Never spending or income,
   * and the server reads a plain row in Lent & borrowed the same way, so
   * the form shows here what will be saved rather than "Normal".
   */
  function pickPerson(contact: Contact) {
    if (kind === "transfer") leaveTransfer();
    setMerchant(contact.name);
    setMerchantTouched(true);
    setAutoMerchant(null);
    if (peopleCategoryId) setCategoryId(peopleCategoryId);
    becomePersonKind(contact.id);
  }

  /** The one contact a merchant names exactly, as the server matches it. */
  function contactNamed(name: string): string | null {
    const wanted = name.trim().toLowerCase();
    const matches = wanted ? (contacts ?? []).filter((contact) => contact.name.trim().toLowerCase() === wanted) : [];
    return matches.length === 1 ? matches[0].id : null;
  }

  /**
   * Lent on a payment, paid back on money in, with `contactId` (when
   * known) down for the whole amount. A payment already marked as split
   * or as paying someone back keeps that, with the person added.
   */
  function becomePersonKind(contactId: string | null) {
    setIsSpecial(false);
    setFixedOn(false);
    setCardPaymentFor("");
    setLoanParts({});
    if (type === "DEBIT" && kind !== "settle") {
      const keepSplit = kind === "split";
      setSplitDraft((draft) => {
        const already = !contactId || draft.people.some((person) => person.contactId === contactId);
        const people = already ? draft.people : [...(keepSplit ? draft.people : []), { contactId, amountMinor: 0 }];
        return keepSplit ? { ...draft, people } : { ...draft, includeMe: false, mode: "equal", people };
      });
      setKind(keepSplit ? "split" : "lent");
      return;
    }
    if (contactId && !settlePeople.some((person) => person.contactId === contactId)) {
      // Whatever is not already on someone, as SettlePanel adds a person.
      const assigned = settlePeople.reduce((sum, person) => sum + person.amountMinor, 0);
      setSettlePeople([...settlePeople, { contactId, amountMinor: Math.max(0, totalMinor - assigned) }]);
    }
    setKind("settle");
  }

  /**
   * Filing something plain under Lent & borrowed means it was lent or paid
   * back - the server will save it so - so the kind follows the category.
   */
  function changeCategory(id: string, merchantName = merchant) {
    setCategoryId(id);
    if (id && id === peopleCategoryId && kind === "normal") becomePersonKind(contactNamed(merchantName));
  }

  async function savePreset() {
    const name = merchant.trim();
    if (!name) return;
    try {
      await api.post<MerchantPreset>("/merchant-presets", { merchant: name, categoryId: categoryId || null });
      setPresets(await api.get<MerchantPreset[]>("/merchant-presets"));
    } catch {
      // A shortcut that failed to save is not worth interrupting the edit.
    }
  }

  function removePreset(preset: MerchantPreset) {
    setPresets((current) => current.filter((p) => p.id !== preset.id));
    api.delete(`/merchant-presets/${preset.id}`).catch(() => undefined);
  }

  /* ---------- transfers ---------- */

  /**
   * A transfer is filed under Transfers and, when the merchant is only a
   * bank's handle (or empty), named for where the money went - "Transfer to
   * Cash" says what an ATM withdrawal was; "NEFT/HDFC00012" does not.
   */
  function nameTransfer(nextType: TransactionType, otherValue: string) {
    if (transfersCategoryId) setCategoryId(transfersCategoryId);
    const otherName = otherValue ? pickerValueName(otherValue, accounts) : null;
    if (!otherName) return;
    const label = nextType === "DEBIT" ? `Transfer to ${otherName}` : `Transfer from ${otherName}`;
    const current = merchant.trim();
    if ((autoMerchant !== null && current === autoMerchant) || (!merchantTouched && looksRaw(current))) {
      setMerchant(label);
      setAutoMerchant(label);
    }
  }

  function changeOtherAccount(value: string) {
    setOtherAccount(value);
    nameTransfer(type, value);
  }

  /* ---------- people ---------- */

  /**
   * Money lent to someone, or paid back by them, is about that person: the
   * merchant a bank message gives it is a UPI handle at best, and none of
   * the spending categories fit. So it takes their name and the people
   * category. An ordinary split - a dinner with Rahul - keeps its merchant
   * and category, and only borrows the name when it has none.
   */
  function nameAfterPerson(name: string, isLend: boolean, paidFor = kind === "paidFor") {
    if (isLend) {
      // Paid at a counter for them: the row is about what they owe.
      setMerchant(paidFor && type === "DEBIT" ? `Owed to ${name}` : name);
      setAutoMerchant(null);
      if (peopleCategoryId) setCategoryId(peopleCategoryId);
    } else if (!merchant.trim()) {
      setMerchant(name);
    }
  }

  function contactName(id: string | undefined): string | null {
    if (!id) return null;
    return contacts?.find((contact) => contact.id === id)?.name ?? null;
  }

  function personAdded(contact: Contact, isFirst: boolean) {
    if (!isFirst) return; // The first person names it.
    nameAfterPerson(contact.name, kind === "settle" || (type === "DEBIT" && isLendKind));
  }

  /** "Include me" off on a payment is lending, so the chip follows it. */
  function changeSplit(next: SplitDraft) {
    setSplitDraft(next);
    if (type === "DEBIT" && next.includeMe !== splitDraft.includeMe) {
      setKind(next.includeMe ? "split" : kind === "paidFor" ? "paidFor" : "lent");
      if (!next.includeMe) becameLend(next.people[0]?.contactId);
    }
  }

  function becameLend(firstContactId: string | undefined, paidFor = kind === "paidFor") {
    const name = contactName(firstContactId);
    if (name) nameAfterPerson(name, true, paidFor);
    else if (peopleCategoryId) setCategoryId(peopleCategoryId);
  }

  /* ---------- kind and direction ---------- */

  function leaveTransfer() {
    if (transfersCategoryId && categoryId === transfersCategoryId) setCategoryId("");
    if (autoMerchant !== null && merchant.trim() === autoMerchant) {
      setMerchant(transaction?.merchant ?? "");
      setAutoMerchant(null);
    }
  }

  function chooseKind(next: Kind) {
    if (next === kind) return;
    if (kind === "transfer") leaveTransfer();
    if (next === "transfer") nameTransfer(type, otherAccount);
    if (next === "split" || next === "lent" || next === "paidFor") {
      setSplitDraft((draft) => ({ ...draft, includeMe: next === "split" }));
      if (next !== "split" && type === "DEBIT") becameLend(splitDraft.people[0]?.contactId, next === "paidFor");
    }
    if (next === "settle") {
      const first = contactName(settlePeople[0]?.contactId);
      if (first) nameAfterPerson(first, true);
      else if (peopleCategoryId) setCategoryId(peopleCategoryId);
    }
    if (next === "cardBill" && !cardPaymentFor && cardAccounts.length === 1) setCardPaymentFor(cardAccounts[0].id);
    if (next === "loan") suggestLoans();
    if (!SPECIAL_KINDS[type].includes(next)) setIsSpecial(false);
    if (!FIXED_KINDS.includes(next)) setFixedOn(false);
    setKind(next);
  }

  /**
   * Changing direction has to drop anything the new one cannot mean, or a
   * category picked as spending stays attached to something that is now
   * income and quietly lands in the wrong total.
   */
  function changeType(next: TransactionType) {
    if (next === type) return;
    setType(next);

    const stillValid = categoriesFor(categories, next).some((category) => category.id === categoryId);
    if (!stillValid) setCategoryId("");

    const nextKind = kindAfterTypeChange(kind, next);
    if (kind === "transfer" && nextKind === "transfer") nameTransfer(next, otherAccount);
    setKind(nextKind);
    // A one-off and keeping money out of the savings bucket are different
    // flags that happen to share a column; neither carries over.
    setIsSpecial(false);
    setFixedOn(false);
    setCardPaymentFor("");
    setLoanParts({});
    // Only a payment goes into a group; money in comes out of one.
    if (next === "CREDIT") setGroupId("");
  }

  /** Keeps a one-person settling-up covering the whole amount as it is corrected. */
  function changeAmount(value: string) {
    const nextMinor = Math.max(0, Math.round(Number.parseFloat(value || "0") * 100) || 0);
    if (settlePeople.length === 1 && settlePeople[0].amountMinor === totalMinor) {
      setSettlePeople([{ ...settlePeople[0], amountMinor: nextMinor }]);
    }
    setAmount(value);
  }

  /**
   * Picking a fixed cost fills in what it is always paid to and always
   * counts as. Only fills what is empty: a merchant already read off a
   * bank message is better evidence than a default recorded weeks ago.
   */
  function pickCommitment(id: string) {
    setCommitmentId(id);
    const picked = commitments.find((commitment) => commitment.id === id);
    if (!picked) return;
    if (!merchant.trim() && picked.merchant) setMerchant(picked.merchant);
    const category = typeof picked.categoryId === "object" ? picked.categoryId?.id : picked.categoryId;
    if (!categoryId && category) setCategoryId(category);
  }

  /* ---------- group ---------- */

  // The active groups to pick from, plus whichever this row is already in
  // - an archived group should not vanish from its own picker.
  const currentGroup = transaction ? groupOf(transaction) : null;
  const groupOptions: { id: string; name: string }[] = [
    ...(activeGroups ?? []).map((group) => ({ id: group.id, name: group.name })),
    ...(currentGroup && !(activeGroups ?? []).some((group) => group.id === currentGroup.id)
      ? [{ id: currentGroup.id, name: `${currentGroup.name} (archived)` }]
      : []),
  ];
  const selectedGroupName =
    groupOptions.find((option) => option.id === groupId)?.name ?? (groupId ? currentGroup?.name : null) ?? null;
  const groupPeople =
    groupDetail && groupDetail.id === groupId
      ? [
          ...groupDetail.members.map((member) => ({ id: member.userId, name: member.isMe ? "You" : member.name })),
          ...groupDetail.contacts.map((contact) => ({ id: contact.contactId, name: contact.name })),
        ]
      : null;

  function pickGroup(id: string) {
    setGroupId(id);
    // Who it was for was said about the group it is leaving.
    if (id !== originalGroupId) {
      setShareMode("everyone");
      setShareChosen([]);
    }
  }

  function chooseShareMode(mode: ShareMode) {
    setShareMode(mode);
    // "Choose who" starts from everyone, to untick from.
    if (mode === "custom" && shareChosen.length === 0 && groupPeople) setShareChosen(groupPeople.map((p) => p.id));
  }

  /* ---------- family ---------- */

  // Any payment can be for family; a transfer or a card bill moved money
  // that was (or will be) counted elsewhere, so it is never for anyone.
  const familyApplies = type === "DEBIT" && kind !== "transfer" && kind !== "cardBill";
  const familyEven = evenShares(totalMinor, familyIds.length);
  const familyShares: FamilyShare[] = familyIds.map((memberId, index) => ({
    memberId,
    amountMinor: familyAmounts === null ? familyEven[index] : toMinor(familyAmounts[memberId] ?? ""),
  }));
  const familyLeft = totalMinor - familyShares.reduce((sum, share) => sum + share.amountMinor, 0);
  const familyName = (id: string) => familyMembers?.find((member) => member.id === id)?.name ?? null;

  function toggleFamily(id: string, on: boolean) {
    if (on === familyIds.includes(id)) return;
    setFamilyIds(on ? [...familyIds, id] : familyIds.filter((other) => other !== id));
    if (familyAmounts === null) return;
    const next = { ...familyAmounts };
    // Someone ticked after amounts were typed gets whatever is not on anyone yet.
    if (on) next[id] = rupeesOf(Math.max(0, familyLeft));
    else delete next[id];
    setFamilyAmounts(next);
  }

  /** Typing one amount fixes the others where the even split had them. */
  function typeFamilyAmount(id: string, text: string) {
    const base =
      familyAmounts ?? Object.fromEntries(familyShares.map((share) => [share.memberId, rupeesOf(share.amountMinor)]));
    setFamilyAmounts({ ...base, [id]: text });
  }

  function memberAdded(member: FamilyMember) {
    setFamilyMembers((list) => [...(list ?? []), member]);
    setAddingMember(false);
    toggleFamily(member.id, true);
  }

  /* ---------- like last time ---------- */

  // Only what the suggestion would actually change: a name, category or
  // family already as it says is nothing to offer.
  const suggested = (() => {
    if (!suggestion?.because) return null;
    const name =
      suggestion.merchant && suggestion.merchant.trim().toLowerCase() !== merchant.trim().toLowerCase()
        ? suggestion.merchant.trim()
        : null;
    const category =
      suggestion.categoryId &&
      suggestion.categoryId !== categoryId &&
      categoriesFor(categories, type).some((candidate) => candidate.id === suggestion.categoryId)
        ? (categories.find((candidate) => candidate.id === suggestion.categoryId) ?? null)
        : null;
    const parts = familyApplies ? suggestion.forFamily.filter((part) => familyName(part.memberId) !== null) : [];
    const sameFamily =
      parts.length === familyShares.length &&
      parts.every((part) =>
        familyShares.some((share) => share.memberId === part.memberId && share.amountMinor === part.amountMinor)
      );
    const family = parts.length > 0 && !sameFamily ? parts : null;
    if (!name && !category && !family) return null;
    return { because: suggestion.because, name, category, family };
  })();

  function applySuggestion() {
    if (!suggested) return;
    if (suggested.name) {
      setMerchant(suggested.name);
      setMerchantTouched(true);
      setAutoMerchant(null);
    }
    if (suggested.category) changeCategory(suggested.category.id, suggested.name ?? merchant);
    if (suggested.family) {
      setFamilyIds(suggested.family.map((part) => part.memberId));
      setFamilyAmounts(Object.fromEntries(suggested.family.map((part) => [part.memberId, rupeesOf(part.amountMinor)])));
    }
    setSuggestion(null);
  }

  /* ---------- categories for a typed name ---------- */

  // What this name was filed under before, most used first, then any
  // category whose own name has the typed text in it.
  const categoryChips = (() => {
    const typed = typedMerchant.toLowerCase();
    if (!typedName || typed.length < 2) return [];
    const allowed = categoriesFor(categories, type);
    const chips: Category[] = [];
    for (const row of categoryHistory) {
      const match = allowed.find((candidate) => candidate.id === row.categoryId);
      if (match && !chips.includes(match)) chips.push(match);
    }
    for (const candidate of allowed) {
      if (candidate.name.toLowerCase().includes(typed) && !chips.includes(candidate)) chips.push(candidate);
    }
    return chips.slice(0, CATEGORY_CHIPS_SHOWN);
  })();

  /* ---------- what it will count as ---------- */

  // Said before the payment is filed rather than after: the point of a
  // limit is to change the next decision, not to report on the last one.
  const cardForThis = cards.find((card) => card.accountId === fromPickerValue(account, cashAccount));
  const cardWarning =
    cardForThis && (cardForThis.state === "over" || cardForThis.state === "close") ? cardForThis : null;

  const pickedLoans = Object.entries(loanParts)
    .map(([id, text]) => ({ loanId: id, amountMinor: Math.round((Number.parseFloat(text) || 0) * 100) }))
    .filter((split) => split.amountMinor > 0 && loans.some((loan) => loan.id === split.loanId));
  const loanForThis = pickedLoans.length === 1 ? loans.find((loan) => loan.id === pickedLoans[0].loanId) : undefined;

  /** Which loans the amount repays, as the server reads it: each one's due part. */
  function suggestLoans() {
    if (Object.values(loanParts).some((text) => Number.parseFloat(text) > 0)) return;
    if (loans.length === 1) {
      setLoanParts({ [loans[0].id]: (totalMinor / 100).toString() });
      return;
    }
    const own = transaction ? `&transactionId=${transaction.id}` : "";
    api
      .get<{ loans: { loanId: string; dueMinor: number }[]; matches: { loanIds: string[] }[] }>(
        `/loans/split-suggestion?amountMinor=${totalMinor}&on=${date}${own}`
      )
      .then((suggestion) => {
        const match = suggestion.matches[0];
        if (!match) return;
        setLoanParts(
          Object.fromEntries(
            match.loanIds.map((id) => [id, ((suggestion.loans.find((loan) => loan.loanId === id)?.dueMinor ?? 0) / 100).toString()])
          )
        );
      })
      .catch(() => undefined);
  }
  const total = formatMoney(totalMinor);
  const counts: { text: string; tone: "debit" | "credit" | "neutral" } = (() => {
    if (type === "DEBIT") {
      switch (kind) {
        case "split":
          return {
            text: `${formatMoney(splitResult.myShareMinor)} is your spending · ${formatMoney(splitResult.othersMinor)} owed back`,
            tone: "debit",
          };
        case "lent":
        case "paidFor":
          return { text: `Not spending — ${total} owed back to you`, tone: "neutral" };
        case "transfer":
          return { text: "Not spending — it only moved between your accounts", tone: "neutral" };
        case "cardBill":
          return { text: "Counts as nothing — the card's purchases were counted when they happened", tone: "neutral" };
        case "loan":
          return {
            text: `${total} of spending${loanForThis ? ` · next instalment on ${loanForThis.label}` : ""}`,
            tone: "debit",
          };
        case "settle":
          return { text: "Not spending — paying back what you owed", tone: "neutral" };
        default:
          if (offLedger)
            return {
              text: `Paid by ${paidByName} — your share is your spending, and ${paidByName} is owed it`,
              tone: "debit",
            };
          if (groupId)
            return {
              text:
                shareMode === "mine"
                  ? `${total} of spending · just yours in ${selectedGroupName ?? "the group"}`
                  : `Split in ${selectedGroupName ?? "the group"} — your contacts' shares are owed back to you`,
              tone: "debit",
            };
          return {
            text: `${total} of spending${isSpecial ? " · a one-off, still in the monthly budget" : ""}`,
            tone: "debit",
          };
      }
    }
    switch (kind) {
      case "salary":
        return { text: "Your salary — a new spending period starts here", tone: "credit" };
      case "refund":
        return { text: "Not income — money back on earlier purchases", tone: "neutral" };
      case "earmark":
        return { text: "Not income — set aside for a purchase still to come", tone: "neutral" };
      case "transfer":
        return { text: "Not income — it only moved between your accounts", tone: "neutral" };
      case "settle":
        return { text: "Not income — paid back what you were owed", tone: "neutral" };
      case "split":
        return {
          text: `${formatMoney(splitResult.myShareMinor)} is income · ${formatMoney(splitResult.othersMinor)} is money coming back`,
          tone: "credit",
        };
      default:
        return {
          text: `${total} of income${isSpecial ? " · kept out of the savings bucket" : " · goes into the savings bucket"}`,
          tone: "credit",
        };
    }
  })();

  /* ---------- saving ---------- */

  function problem(): string | null {
    const rupees = Number.parseFloat(amount);
    if (!Number.isFinite(rupees) || rupees <= 0) return "Enter an amount greater than zero.";
    if (kind === "transfer" && otherAccount && otherAccount === account)
      return "Money can't move from an account to itself — pick a different one.";
    if (isSplitKind && splitResult.error) return splitResult.error;
    if (kind === "settle") {
      const assigned = settlePeople.reduce((sum, person) => sum + person.amountMinor, 0);
      if (assigned > totalMinor) return `The people add up to more than ${total}.`;
    }
    if (kind === "cardBill" && !cardPaymentFor) return "Pick which card's bill this paid.";
    if (kind === "cardBill" && !(cardDiscountMinor >= 0)) return "Type the discount as an amount, or leave it empty.";
    if (kind === "loan" && pickedLoans.length === 0) return "Say how much went to which loan.";
    if (kind === "loan" && pickedLoans.reduce((sum, split) => sum + split.amountMinor, 0) > totalMinor)
      return "The loans add up to more than the payment.";
    if (type === "DEBIT" && groupId && shareMode === "custom" && shareChosen.length === 0)
      return "Tick at least one person in the group it was for.";
    if (familyApplies && familyLeft < 0)
      return `The family members add up to ${formatMoney(-familyLeft)} more than the ${total} paid. Lower someone's part.`;
    return paidFor.problem() ?? extras.problem();
  }

  /** `thenLink` opens the purchase picker once saved (refunds and earmarks). */
  async function save(thenLink = false) {
    const wrong = problem();
    if (wrong) {
      setError(wrong);
      return;
    }

    setSaving(true);
    setError(null);
    const isDebit = type === "DEBIT";
    const transferOther = kind === "transfer" ? fromPickerValue(otherAccount, cashAccount) : null;
    // In a group, an ordinary payment's split is the group's to work out:
    // the form says which group and who it was for, never a split of its own.
    const inGroup = isDebit && !!groupId;
    const groupKeepsSplit = inGroup && kind === "normal";
    const groupFields: Record<string, unknown> = inGroup
      ? { groupId, groupShareWith: shareWithFor(shareMode, myUserId, shareChosen) }
      : originalGroupId
        ? { groupId: null }
        : {};
    const body = {
      amountMinor: totalMinor,
      type,
      merchant: merchant.trim() || null,
      note: note.trim() || null,
      categoryId: categoryId || null,
      // Someone else's payment never touched an account of the user's.
      accountId: offLedger ? null : fromPickerValue(account, cashAccount),
      occurredAt: fromIstParts(date, time),
      // A card bill found as both legs of a transfer keeps that mark.
      isTransfer: kind === "transfer" || (kind === "cardBill" && !!transaction?.isTransfer),
      transferAccountId: transferOther,
      isSpecial: specialApplies && isSpecial,
      isSalary: !isDebit && kind === "salary",
      isEarmarked: !isDebit && kind === "earmark",
      cardPaymentFor: isDebit && kind === "cardBill" ? cardPaymentFor || null : null,
      ...(isDebit && kind === "cardBill" ? { cardDiscountMinor } : {}),
      commitmentId: fixedApplies && fixedOn ? commitmentId || null : null,
      // Every loan it repays and how much went to each; short of the whole
      // payment is fine - the rest is saved as not put down to a loan yet.
      loanSplits: isDebit && kind === "loan" ? pickedLoans : [],
      isSettlement: kind === "settle",
      // Paid at a counter for them: lending, shown apart from it.
      paidFor: isDebit && kind === "paidFor",
      giftForContactId: isDebit && isGift ? giftForId || null : null,
      // Who in the family it was for. An empty list clears it; money in never has any.
      ...(isDebit ? { forFamily: familyApplies ? familyShares.filter((share) => share.amountMinor > 0) : [] } : {}),
      // What it bought ("Paid for"). Only a payment has any; an empty list clears them.
      ...paidFor.fields(),
      ...extras.fields(),
      ...groupFields,
      ...(groupKeepsSplit
        ? {}
        : {
            split: isSplitKind
              ? { myShareMinor: splitResult.myShareMinor, groupLabel: splitDraft.groupLabel.trim() || null }
              : null,
            // Only a split or a settling-up has anyone else in it.
            people: isSplitKind
              ? splitResult.people.filter((person) => person.amountMinor > 0)
              : kind === "settle"
                ? settlePeople.filter((person) => person.amountMinor > 0).map(extras.withElsewhere)
                : [],
          }),
    };

    try {
      const saved = savedOrCreatedId
        ? await api.patch<Transaction>(`/transactions/${savedOrCreatedId}`, body)
        : await api.post<Transaction>("/transactions", { ...body, currency: "INR" });
      // Giving a payment its first category earns coins; keep the balance in step.
      void loadRewards();
      // Bills picked before it existed go up now that it does.
      const bills = await paidFor.afterSave(saved.id);
      if (bills.failed.length > 0) {
        setCreated(saved);
        onSaved({ ...saved, receipts: [...(saved.receipts ?? []), ...bills.attached] });
        setError(
          `Saved, but ${bills.failed.length === 1 ? "a bill" : `${bills.failed.length} bills`} couldn't be attached — ${bills.failed.join(
            "; "
          )}. Save again to try again, or remove ${bills.failed.length === 1 ? "it" : "them"}.`
        );
        setSaving(false);
        return;
      }
      onSaved(bills.attached.length > 0 ? { ...saved, receipts: [...(saved.receipts ?? []), ...bills.attached] } : saved);
      onClose();
      if (thenLink) onMarkRefund?.(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the change.");
      setSaving(false);
    }
  }
  saveRef.current = () => {
    if (!saving) void save();
  };

  async function remove() {
    if (!transaction) return;
    setSaving(true);
    try {
      await api.delete(`/transactions/${transaction.id}`);
      onDeleted?.(transaction.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't delete it.");
      setSaving(false);
    }
  }

  async function unmerge() {
    if (!transaction) return;
    setSaving(true);
    setError(null);
    try {
      await api.post(`/transactions/${transaction.id}/unmerge`);
      onSaved(transaction);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't separate that transaction.");
      setSaving(false);
    }
  }

  /* ---------- layout ---------- */

  const kindOptions = kindsFor(type).filter((option) => {
    if (option.kind === "cardBill") return cardAccounts.length > 0 || kind === "cardBill";
    if (option.kind === "loan") return loans.length > 0 || kind === "loan";
    return true;
  });

  const accountRow =
    kind === "transfer" ? (
      type === "DEBIT" ? (
        <>
          <AccountSelect id="e-account" label="From" value={account} onChange={setAccount} accounts={accounts} />
          <AccountSelect
            id="e-account-other"
            label="To"
            value={otherAccount}
            onChange={changeOtherAccount}
            accounts={accounts}
            placeholder="Choose where it went"
          />
        </>
      ) : (
        <>
          <AccountSelect
            id="e-account-other"
            label="From"
            value={otherAccount}
            onChange={changeOtherAccount}
            accounts={accounts}
            placeholder="Choose where it came from"
          />
          <AccountSelect id="e-account" label="To" value={account} onChange={setAccount} accounts={accounts} />
        </>
      )
    ) : (
      <AccountSelect id="e-account" label="Account" value={account} onChange={setAccount} accounts={accounts} />
    );

  const noteField = (
    <div className="form-row">
      <label htmlFor="e-note">Note</label>
      <input
        id="e-note"
        className="filter-input"
        placeholder="Optional"
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
    </div>
  );

  const earmarkSpentMinor = transaction?.isEarmarked
    ? transaction.refundOf.reduce((sum, link) => sum + link.amountMinor, 0)
    : 0;
  const refundLinkedMinor = transaction ? transaction.refundOf.reduce((sum, link) => sum + link.amountMinor, 0) : 0;

  const panel = (() => {
    switch (kind) {
      case "split":
      case "lent":
      case "paidFor":
        return (
          <SplitPanel
            type={type}
            totalMinor={totalMinor}
            contacts={contacts}
            draft={splitDraft}
            result={splitResult}
            onChange={changeSplit}
            onPersonAdded={personAdded}
          />
        );
      case "settle":
        return (
          <>
            <SettlePanel
              type={type}
              totalMinor={totalMinor}
              contacts={contacts}
              people={settlePeople}
              onChange={setSettlePeople}
              onPersonAdded={personAdded}
            />
            {extras.settleExtras}
          </>
        );
      case "transfer":
        return (
          <p className="field-hint">
            Left out of spending and income — the money only moved. Cash counts as an account, so an ATM
            withdrawal is a transfer to Cash. {otherAccount ? "" : "Pick the other account below."}
          </p>
        );
      case "cardBill":
        // A bill payment usually produces one message, from the bank being
        // debited, with nothing on the card side to pair it with - so the
        // automatic transfer detection can never find it.
        return (
          <>
            {cardCredits.length > 0 && (
              <div className="form-row">
                <span className="card-credits-label">Which card got it?</span>
                <div className="card-credits" role="group" aria-label="Payments your cards received">
                  {cardCredits.map((credit) => {
                    const picked = credit.cardId === cardPaymentFor && credit.discountMinor === cardDiscountMinor;
                    return (
                      <button
                        key={credit.transactionId}
                        type="button"
                        className={`card-credit${picked ? " on" : ""}`}
                        aria-pressed={picked}
                        onClick={() => {
                          setCardPaymentFor(credit.cardId);
                          setCardDiscount(credit.discountMinor ? (credit.discountMinor / 100).toFixed(2) : "");
                        }}
                      >
                        <span className="card-credit-main">
                          <span className="card-credit-name">{credit.cardName}</span>
                          <span className="card-credit-sub">
                            {formatShortDate(credit.occurredAt)} ·{" "}
                            {credit.discountMinor ? `${formatMoney(credit.discountMinor)} discount` : "same amount"}
                          </span>
                        </span>
                        <span className="num">{formatMoney(credit.amountMinor)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="form-row">
              <label htmlFor="e-cardbill">Which card's bill?</label>
              <select
                id="e-cardbill"
                className="filter-select"
                value={cardPaymentFor}
                onChange={(e) => setCardPaymentFor(e.target.value)}
              >
                <option value="">Choose a card</option>
                {cardAccounts.map((card) => (
                  <option key={card.id} value={card.id}>
                    {accountLabel(card)}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-row">
              <label htmlFor="e-carddiscount">Discount (₹, optional)</label>
              <input
                id="e-carddiscount"
                className="filter-input"
                inputMode="decimal"
                placeholder="0"
                value={cardDiscount}
                onChange={(e) => setCardDiscount(e.target.value)}
              />
            </div>
            <p className="field-hint">
              {cardDiscountMinor > 0
                ? `The card got ${formatMoney(totalMinor + cardDiscountMinor)}: what you paid and the discount.`
                : "If CRED or another app took something off, what it took off. The card got that much more."}
            </p>
            <p className="field-hint">
              Counts as nothing. Every purchase on that card was already counted the day it happened, so
              counting the bill too would book the same money twice.
            </p>
          </>
        );
      case "loan":
        // A loan has no purchase to keep out of the totals the way an
        // EMI's does, so this always counts in full - the picker only says
        // which schedule the payment closes off next.
        return (
          <>
            <div className="form-row">
              <span className="field-label">Which loans, and how much to each?</span>
              <div className="tx-parts">
                {loans.map((loan) => (
                  <div key={loan.id} className="tx-part">
                    <span className="tx-part-name">
                      {loan.label}
                      <span className="field-hint">
                        {formatMoney(loan.monthlyAmountMinor)} a month · {loan.paidCount} of {loan.months} paid
                      </span>
                    </span>
                    <input
                      className="tx-part-amount"
                      inputMode="decimal"
                      placeholder="₹"
                      aria-label={`To ${loan.label}`}
                      value={loanParts[loan.id] ?? ""}
                      onChange={(e) => setLoanParts({ ...loanParts, [loan.id]: e.target.value })}
                    />
                  </div>
                ))}
              </div>
            </div>
            <p className="field-hint">
              Each part claims that loan's next instalments. Short of the whole payment is fine — the rest is kept as not put down
              to a loan yet.
            </p>
          </>
        );
      case "salary":
        // Only a person can say which credit is the month's pay: it lands a
        // day either side of when it should, and a month with leave in it
        // is smaller than the figure in the profile.
        return (
          <p className="field-hint">
            Starts the spending period here, and uses this amount rather than the one in Budget.
          </p>
        );
      case "refund":
        return (
          <>
            <p className="field-hint">
              {refundLinkedMinor > 0 && transaction && !transaction.isEarmarked
                ? `Linked to ${transaction.refundOf.length === 1 ? "1 purchase" : `${transaction.refundOf.length} purchases`} · ${formatMoney(refundLinkedMinor)} of it is money back. Anything not linked counts as income.`
                : "Link it to the purchases it gives money back on. Until then it counts as income."}
            </p>
            {onMarkRefund && (
              <div>
                <button type="button" className="btn btn-sm" onClick={() => save(true)} disabled={saving}>
                  <Icon name="ic-link" />
                  {transaction && transaction.refundOf.length > 0 && !transaction.isEarmarked
                    ? "Save and change refund link"
                    : "Save and pick the purchase"}
                </button>
              </div>
            )}
          </>
        );
      case "earmark":
        return (
          <>
            <p className="field-hint">
              Not counted as income. When you buy the thing, link the purchase to this money.
            </p>
            {transaction?.isEarmarked && (
              <div className="tx-earmark-state">
                <span>
                  <b className="num">{formatMoney(earmarkSpentMinor)}</b> spent
                  {transaction.refundOf.length > 0
                    ? ` on ${transaction.refundOf.length === 1 ? "1 purchase" : `${transaction.refundOf.length} purchases`}`
                    : ""}
                </span>
                <span>
                  <b className="num">{formatMoney(Math.max(0, transaction.amountMinor - earmarkSpentMinor))}</b> still
                  waiting
                </span>
              </div>
            )}
            <div className="tx-panel-actions">
              {!isNew && onMarkRefund && (
                <button type="button" className="btn btn-sm" onClick={() => save(true)} disabled={saving}>
                  <Icon name="ic-link" />
                  What did this pay for?
                </button>
              )}
              {transaction?.isEarmarked && (
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => chooseKind("normal")}>
                  No longer needed — count as income
                </button>
              )}
            </div>
          </>
        );
      default:
        return null;
    }
  })();

  const showGroup = type === "DEBIT" && (groupOptions.length > 0 || !!groupId);
  // A gift is filed under Gifting, and can say who it was for.
  const isGift = type === "DEBIT" && categories.some((category) => category.id === categoryId && category.name === "Gifting");
  const showFixed = fixedApplies && (commitments.length > 0 || fixedOn);
  const hasAlso = specialApplies || showFixed || extras.anyToggle || isGift;
  const canConvertToEmi = !isNew && !!onConvertToEmi && type === "DEBIT" && !transaction.emiPlanId;
  const hasMore = !isNew;

  const categoryField = (
    <div className="form-row">
      <label htmlFor="e-category">Category</label>
      <select
        id="e-category"
        className="filter-select"
        value={categoryId}
        onChange={(e) => changeCategory(e.target.value)}
      >
        <option value="">Uncategorized</option>
        {categoriesFor(categories, type).map((category) => (
          <option key={category.id} value={category.id}>
            {category.name}
          </option>
        ))}
      </select>
    </div>
  );

  const title = isNew ? "Add a payment" : type === "DEBIT" ? "Payment" : "Money in";
  const sourceNote = isNew
    ? "Record something by hand"
    : `From ${
        transaction!.source === "EMAIL"
          ? "an email"
          : transaction!.source === "SMS"
            ? "an SMS"
            : transaction!.source === "STATEMENT"
              ? "a statement"
              : "manual entry"
      }`;

  return (
    <>
      {/* Only shown when the panel floats over the list on a narrow screen. */}
      <div className="txn-editor-scrim" onClick={onClose} aria-hidden="true" />
      <div className="txn-editor-pane">
        <aside className="txn-editor" role="dialog" aria-labelledby="tx-editor-title">
          <header className="txn-editor-head">
            <div className="txn-editor-heading">
              <h2 id="tx-editor-title">{title}</h2>
              <span className="txn-editor-note">{sourceNote}</span>
            </div>
            <button className="icon-btn round" onClick={onClose} aria-label="Close editor" title="Close (Esc)">
              <Icon name="ic-x" />
            </button>
          </header>

          <div className="txn-editor-body">
            <section className="tx-hero-block" aria-label="Amount and direction">
              <div className="tx-amount-row">
                <div className={`tx-hero is-${type.toLowerCase()}`}>
                  <label htmlFor="e-amount" className="sr-only">
                    Amount
                  </label>
                  <div className="tx-hero-input">
                    <span className="tx-hero-sign" aria-hidden="true">
                      ₹
                    </span>
                    <input
                      id="e-amount"
                      inputMode="decimal"
                      placeholder="0"
                      value={amount}
                      onChange={(e) => changeAmount(e.target.value)}
                      autoFocus={isNew}
                      autoComplete="off"
                    />
                  </div>
                </div>
                <div className="seg tx-dir" role="radiogroup" aria-label="Direction">
                  {(
                    [
                      ["DEBIT", "Out", "Money out"],
                      ["CREDIT", "In", "Money in"],
                    ] as [TransactionType, string, string][]
                  ).map(([value, label, full]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={type === value}
                      aria-label={full}
                      className={type === value ? "on" : ""}
                      onClick={() => changeType(value)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <p className={`tx-counts is-${counts.tone}`} aria-live="polite">
                {counts.text}
              </p>
            </section>

            {suggested && (
              <div className="tx-suggest" role="region" aria-label="Like last time">
                <Icon name="ic-sparkles" />
                <div className="tx-suggest-body">
                  <span className="tx-suggest-title">
                    {SUGGEST_REASONS[suggested.because]} {suggested.name ? `your last “${suggested.name}”` : "last time"}
                  </span>
                  <span className="tx-suggest-detail">
                    {[
                      suggested.category?.name,
                      suggested.family &&
                        `for ${namesList(suggested.family.map((part) => familyName(part.memberId) ?? "someone"))}`,
                    ]
                      .filter(Boolean)
                      .join(" · ") || `Name it “${suggested.name}”`}
                  </span>
                </div>
                <div className="tx-suggest-actions">
                  <button type="button" className="btn btn-sm btn-primary" onClick={applySuggestion}>
                    Use
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => setSuggestion(null)}
                    aria-label="Not this time"
                    title="Not this time"
                  >
                    <Icon name="ic-x" />
                  </button>
                </div>
              </div>
            )}

            {!offLedger && (
            <section className="field" aria-labelledby="tx-kind-title">
              <span id="tx-kind-title">Kind</span>
              <div className="tx-kinds" role="radiogroup" aria-labelledby="tx-kind-title">
                {kindOptions.map((option) => (
                  <button
                    key={option.kind}
                    type="button"
                    role="radio"
                    aria-checked={kind === option.kind}
                    title={option.hint}
                    className={`chip${kind === option.kind ? " on" : ""}`}
                    onClick={() => chooseKind(option.kind)}
                  >
                    {kind === option.kind && <Icon name="ic-check" />}
                    {option.label}
                  </button>
                ))}
              </div>
            </section>
            )}

            {panel && <div className="tx-panel">{panel}</div>}

            <div className="tx-pair">
              {offLedger ? (
                <div className="form-row">
                  <span className="field-label">Paid by</span>
                  <p className="tx-group-paid">
                    {paidByName} — not from any of your accounts, so no balance moves.
                  </p>
                </div>
              ) : (
                accountRow
              )}
              {kind !== "transfer" && categoryField}
            </div>

            {cardWarning && (
              <div className={`card-strip-row callout is-${cardWarning.state}`}>
                <Icon name="ic-credit-card" />
                <span>
                  <b>{cardWarning.name}</b> {creditWarning(cardWarning)}.
                </span>
              </div>
            )}

            <MerchantField
              label={paidFor.applies ? "Paid to" : "Merchant"}
              value={merchant}
              placeholder={type === "DEBIT" ? "Who was paid" : "Who paid you"}
              presets={presets}
              people={contacts}
              personPicked={
                isSplitKind
                  ? (splitDraft.people[0]?.contactId ?? null)
                  : kind === "settle"
                    ? (settlePeople[0]?.contactId ?? null)
                    : null
              }
              onType={typeMerchant}
              onPreset={applyPreset}
              onPerson={pickPerson}
              onSavePreset={savePreset}
              onRemovePreset={removePreset}
              below={
                categoryChips.length > 0 && (
                  <div className="preset-row tx-cat-suggest" role="group" aria-label="Categories for this name">
                    <span className="tx-cat-suggest-label">File under</span>
                    {categoryChips.map((category) => (
                      <button
                        key={category.id}
                        type="button"
                        className={`preset-chip tx-cat-chip${category.id === categoryId ? " is-current" : ""}`}
                        aria-pressed={category.id === categoryId}
                        onClick={() => changeCategory(category.id)}
                      >
                        {category.color && <span className="preset-dot" style={{ background: category.color }} />}
                        {category.name}
                      </button>
                    ))}
                  </div>
                )
              }
            />

            {paidFor.section}

            {kind === "transfer" && categoryField}

            <div className="tx-pair">
              <div className="form-row">
                <label htmlFor="e-date">Date</label>
                <input
                  id="e-date"
                  type="date"
                  className="filter-input"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </div>
              <div className="form-row">
                <label htmlFor="e-time">Time</label>
                <input
                  id="e-time"
                  type="time"
                  className="filter-input"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                />
              </div>
            </div>

            {noteField}

            {familyApplies && (
              <section className="field tx-family" aria-labelledby="tx-family-title">
                <div className="tx-family-head">
                  <span id="tx-family-title" className="field-label">
                    For family
                  </span>
                  <span className="spacer" />
                  {familyMembers && familyMembers.length > 0 && (
                    <>
                      <button type="button" className="link-button" onClick={() => setAddingMember(true)}>
                        Add someone
                      </button>
                      <Link to="/circle?tab=family" className="tx-manage-link">
                        Manage family
                      </Link>
                    </>
                  )}
                </div>
                {familyMembers === null ? null : familyMembers.length === 0 ? (
                  <div className="tx-family-empty">
                    <span className="field-hint">
                      Was this for someone in your family? Add them once, then tick them on any payment. Nobody owes
                      anything — this is only where the money went.
                    </span>
                    <button type="button" className="btn btn-sm" onClick={() => setAddingMember(true)}>
                      <Icon name="ic-plus" /> Add family member
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="tx-family-members" role="group" aria-label="Who was this for?">
                      {familyMembers.map((member) => (
                        <label key={member.id} className="tx-toggle">
                          <input
                            type="checkbox"
                            checked={familyIds.includes(member.id)}
                            onChange={(e) => toggleFamily(member.id, e.target.checked)}
                          />
                          <span>
                            {member.name} <small>{member.relation}</small>
                          </span>
                        </label>
                      ))}
                    </div>
                    {familyShares.length > 0 && (
                      <div className="tx-family-parts">
                        {familyShares.map((share) => {
                          const name = familyName(share.memberId) ?? "…";
                          return (
                            <div key={share.memberId} className="tx-part">
                              <span className="tx-part-name">{name}</span>
                              <input
                                className="filter-input tx-part-amount"
                                inputMode="decimal"
                                placeholder="₹"
                                aria-label={`How much was for ${name}`}
                                value={
                                  familyAmounts === null
                                    ? rupeesOf(share.amountMinor)
                                    : (familyAmounts[share.memberId] ?? "")
                                }
                                onChange={(e) => typeFamilyAmount(share.memberId, e.target.value)}
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <div className="tx-family-foot">
                      {familyLeft < 0 ? (
                        <p className="form-error tx-inline-error" role="alert">
                          That's {formatMoney(-familyLeft)} more than the {total} paid.
                        </p>
                      ) : (
                        <p className="field-hint">
                          {familyShares.length === 0
                            ? "Who was this for? Tick one or more — still your spending."
                            : familyLeft > 0
                              ? `${formatMoney(familyLeft)} left unassigned — that part wasn't for anyone in particular.`
                              : "Nobody owes anything — this is only where the money went."}
                        </p>
                      )}
                      {familyShares.length > 1 && familyAmounts !== null && (
                        <button type="button" className="link-button" onClick={() => setFamilyAmounts(null)}>
                          Split equally
                        </button>
                      )}
                    </div>
                  </>
                )}
              </section>
            )}

            {showGroup && (
              <section className="field tx-group" aria-labelledby="tx-group-title">
                <label id="tx-group-title" htmlFor="e-group">
                  Group
                </label>
                <select
                  id="e-group"
                  className="filter-select"
                  value={groupId}
                  onChange={(e) => pickGroup(e.target.value)}
                  // Someone else's payment lives in its group; deleting it is how it goes.
                  disabled={offLedger}
                >
                  <option value="">Not in a group</option>
                  {groupOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.name}
                    </option>
                  ))}
                </select>
                {groupId && (
                  <ShareChooser
                    mode={shareMode}
                    onMode={chooseShareMode}
                    people={groupPeople}
                    chosen={shareChosen}
                    onChosen={setShareChosen}
                  />
                )}
                <span className="field-hint">
                  {offLedger
                    ? `${paidByName} paid this for the group. Delete it to take it out.`
                    : groupId
                      ? kind === "normal"
                        ? "Split equally unless you say otherwise. Your contacts' shares show on the People page."
                        : "This kind keeps its own split; the group only uses it for who owes whom."
                      : "Put it in a group to split it with the people in it. Nothing goes in on its own."}
                </span>
              </section>
            )}

            {hasAlso && (
              <div className="tx-also">
                <span className="tx-also-label">Also</span>
                <div className="tx-also-toggles">
                  {/* On a payment, a marker for a rare big purchase - the
                      laptop, not the lunch - so it can be told apart. It is
                      real spending and counts against the monthly budget
                      like anything else. On money in, the same flag keeps a
                      windfall out of the savings bucket. */}
                  {specialApplies && (
                    <label
                      className="tx-toggle"
                      title={
                        type === "DEBIT"
                          ? "Marks a rare, big purchase so it stands out. It still counts against the monthly budget."
                          : "Money in normally tops up the savings bucket at the end of the month"
                      }
                    >
                      <input type="checkbox" checked={isSpecial} onChange={(e) => setIsSpecial(e.target.checked)} />
                      <span>{type === "DEBIT" ? "One-off purchase" : "Keep out of savings bucket"}</span>
                    </label>
                  )}
                  {/* Marking the payment rather than ticking a due date is
                      what lets a bill be paid early, and what makes a part
                      payment tellable from none. */}
                  {showFixed && (
                    <label className="tx-toggle" title="Still counts as spending">
                      <input
                        type="checkbox"
                        checked={fixedOn}
                        onChange={(e) => {
                          setFixedOn(e.target.checked);
                          if (e.target.checked && !commitmentId && commitments.length === 1)
                            pickCommitment(commitments[0].id);
                        }}
                      />
                      <span>Fixed monthly cost</span>
                    </label>
                  )}
                  {extras.toggles}
                </div>
                {showFixed && fixedOn && (
                  <div className="form-row">
                    <label htmlFor="e-commitment">Which fixed cost?</label>
                    <select
                      id="e-commitment"
                      className="filter-select"
                      value={commitmentId}
                      onChange={(e) => pickCommitment(e.target.value)}
                    >
                      <option value="">Choose one</option>
                      {commitments.map((commitment) => (
                        <option key={commitment.id} value={commitment.id}>
                          {commitment.name} · {formatMoney(commitment.amountMinor)} a month
                        </option>
                      ))}
                    </select>
                    <span className="field-hint">
                      Still counts as spending. Sending less than usual is fine — Home says what went
                      short rather than treating it as unpaid.
                    </span>
                  </div>
                )}
                {isGift && (
                  <div className="form-row tx-extra">
                    <label htmlFor="e-gift">Who was the gift for?</label>
                    <select id="e-gift" className="filter-select" value={giftForId} onChange={(e) => setGiftForId(e.target.value)}>
                      <option value="">Nobody in particular</option>
                      {(contacts ?? []).map((contact) => (
                        <option key={contact.id} value={contact.id}>
                          {contact.name}
                        </option>
                      ))}
                    </select>
                    <span className="field-hint">Still your spending; this only says who it was for.</span>
                  </div>
                )}
                {extras.panels}
              </div>
            )}

            {hasMore && (
              <section className="tx-more" aria-labelledby="tx-more-title">
                <span id="tx-more-title" className="field-label">
                  More
                </span>
                <button type="button" className="link-row" onClick={() => setRawOpen(true)} disabled={saving}>
                  <Icon name="ic-message" />
                  <span className="link-row-label">
                    {mergedCount > 1 ? "See the original messages" : "See the original message"}
                  </span>
                  <span className="link-row-value">
                    {mergedCount > 1
                      ? `${mergedCount} messages`
                      : transaction!.source === "EMAIL"
                        ? "Email"
                        : transaction!.source === "SMS"
                          ? "SMS"
                          : transaction!.source === "STATEMENT"
                            ? "Statement"
                            : "Added by hand"}
                  </span>
                  <Icon name="ic-chevron-right" />
                </button>
                {mergedCount > 1 && (
                  <button
                    type="button"
                    className="link-row"
                    onClick={unmerge}
                    disabled={saving}
                    title="Undo the merge: one transaction per message"
                  >
                    <Icon name="ic-link" />
                    <span className="link-row-label">Separate into {mergedCount}</span>
                    <span className="link-row-value">Undo the merge</span>
                    <Icon name="ic-chevron-right" />
                  </button>
                )}
                {canConvertToEmi && (
                  <button
                    type="button"
                    className="link-row"
                    onClick={() => onConvertToEmi!(transaction!)}
                    disabled={saving}
                  >
                    <Icon name="ic-calendar" />
                    <span className="link-row-label">Convert to EMI</span>
                    <span className="link-row-value">Spread it over months</span>
                    <Icon name="ic-chevron-right" />
                  </button>
                )}
              </section>
            )}
          </div>

          {error && (
            <p className="form-error tx-error" role="alert">
              {error}
            </p>
          )}

          <footer className="txn-editor-foot">
            {!isNew && onDeleted && (
              <button
                className={`btn btn-lg ${confirmDelete ? "btn-danger" : "btn-danger-text"}`}
                onClick={() => (confirmDelete ? remove() : setConfirmDelete(true))}
                disabled={saving}
              >
                <Icon name="ic-trash" />
                {confirmDelete ? "Really delete?" : "Delete"}
              </button>
            )}
            <span className="modal-actions-spacer" />
            <button className="btn btn-lg" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button className="btn btn-lg btn-primary" onClick={() => save()} disabled={saving}>
              {saving ? "Saving…" : isNew ? "Add" : "Save"}
            </button>
          </footer>
        </aside>
        <p className="txn-editor-footnote">
          The editor opens beside the list. Click another row to switch; unsaved changes are dropped. Ctrl+Enter saves,
          Esc closes.
        </p>
      </div>

      {rawOpen && transaction && <RawMessageModal transaction={transaction} onClose={() => setRawOpen(false)} />}
      {addingMember && (
        <FamilyMemberModal member={null} onClose={() => setAddingMember(false)} onSaved={memberAdded} />
      )}
    </>
  );
}

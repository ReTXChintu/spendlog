import { Schema, Types, model } from "mongoose";
import { ACCOUNT_TYPES, AccountType } from "../../types";

/**
 * Something the user never wants to see in SpendLog again: an account or
 * card that is not theirs, one statement, every statement for an account,
 * or any message saying a particular thing.
 *
 * Kept apart from the rest of the models on purpose. Nothing else reads
 * it except the two places money comes in (parsing/ingest.ts for SMS and
 * email, statements.service.ts for statements), through blocklist.match.ts.
 *
 *   ACCOUNT             - every message and statement for this bank + last
 *                         four. The account itself is removed when blocked.
 *   STATEMENT           - one statement, by the mail it came in and by what
 *                         the file is, so the mailbox sync never reads it
 *                         again.
 *   ACCOUNT_STATEMENTS  - every statement for these last four digits. The
 *                         account and its SMS/email payments stay.
 *   TEXT                - any SMS or email containing these words.
 */
export const BLOCK_KINDS = ["ACCOUNT", "STATEMENT", "ACCOUNT_STATEMENTS", "TEXT"] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];

export interface BlockedAlias {
  bankName: string;
  last4: string | null;
  accountType: AccountType;
}

export interface BlockedItemDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  kind: BlockKind;
  /// What the list shows: "Federal Bank ..3295", "HDFC statement, Nov 2026".
  label: string;

  /// ACCOUNT and ACCOUNT_STATEMENTS. A null bank name means any bank with
  /// these last four digits; a null type means any sort of account.
  bankName?: string | null;
  last4?: string | null;
  accountType?: AccountType | null;
  /// The other spellings the blocked account was known by, so a message
  /// spelling the bank either way is still caught.
  aliases: BlockedAlias[];
  /// The blocked account's statement password (still encrypted), so its
  /// statements keep opening - which is the only way to see whose they are
  /// and skip them, rather than leave them on the list as "locked".
  statementPassword?: string | null;

  /// STATEMENT: the three ways a statement names itself.
  mailKey?: string | null;
  fileHash?: string | null;
  sourceRef?: string | null;

  /// TEXT: matched case-insensitively against the whole message.
  text?: string | null;

  /// What blocking took away, for the list to say. Unblocking never
  /// brings it back.
  removedTransactions: number;
  removedStatements: number;

  createdAt: Date;
  updatedAt: Date;
}

const aliasSchema = new Schema<BlockedAlias>(
  {
    bankName: { type: String, required: true },
    last4: { type: String, default: null },
    accountType: { type: String, enum: ACCOUNT_TYPES, required: true },
  },
  { _id: false }
);

const blockedItemSchema = new Schema<BlockedItemDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    kind: { type: String, enum: BLOCK_KINDS, required: true },
    label: { type: String, required: true },
    bankName: { type: String, default: null },
    last4: { type: String, default: null },
    accountType: { type: String, enum: ACCOUNT_TYPES, default: null },
    aliases: { type: [aliasSchema], default: [] },
    statementPassword: { type: String, default: null },
    mailKey: { type: String, default: null },
    fileHash: { type: String, default: null },
    sourceRef: { type: String, default: null },
    text: { type: String, default: null },
    removedTransactions: { type: Number, default: 0 },
    removedStatements: { type: Number, default: 0 },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      versionKey: false,
      transform: (_doc: unknown, ret: Record<string, unknown>) => {
        delete ret._id;
        // Like an account's: never leaves the server, even encrypted.
        delete ret.statementPassword;
        delete ret.aliases;
        return ret;
      },
    },
    toObject: { virtuals: true },
  }
);

export const BlockedItem = model<BlockedItemDoc>("BlockedItem", blockedItemSchema);

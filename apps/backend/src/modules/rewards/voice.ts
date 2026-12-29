import { Types } from "mongoose";
import { NOTE_VOICES, NoteVoice, User } from "../../models";
import { istDayKey } from "../../time";

/**
 * The voice SpendLog's notifications speak in: cheeky, Hinglish, coach, or
 * a mix that changes by the day. It is picked on the phone and kept here
 * too, so what the server sends matches what the phone schedules itself.
 *
 * Somebody who has never picked gets "coach": the plain wording every
 * notification had before there was a choice.
 */
export type SpokenVoice = Exclude<NoteVoice, "mix">;

const SPOKEN: readonly SpokenVoice[] = ["cheeky", "hinglish", "coach"];

export function isNoteVoice(value: unknown): value is NoteVoice {
  return typeof value === "string" && (NOTE_VOICES as readonly string[]).includes(value);
}

/**
 * The voice a choice lands on for a day. A mix is steady through the day
 * and differs by `salt`, so two kinds of notice on one morning need not
 * sound the same.
 */
export function spokenVoice(voice: NoteVoice | null | undefined, day: string, salt = 0): SpokenVoice {
  if (!voice) return "coach";
  if (voice !== "mix") return voice;
  const dayNumber = Math.floor(Date.parse(`${day}T00:00:00.000Z`) / (24 * 60 * 60 * 1000));
  return SPOKEN[(((dayNumber + salt) % SPOKEN.length) + SPOKEN.length) % SPOKEN.length];
}

/** The voice to use for one person today. */
export async function voiceFor(userId: Types.ObjectId, now = new Date(), salt = 0): Promise<SpokenVoice> {
  const user = await User.findById(userId).select("noteVoice").lean();
  return spokenVoice(user?.noteVoice, istDayKey(now), salt);
}

export async function saveVoice(userId: Types.ObjectId, voice: NoteVoice): Promise<void> {
  await User.updateOne({ _id: userId }, { $set: { noteVoice: voice } });
}

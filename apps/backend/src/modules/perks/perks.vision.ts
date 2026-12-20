import { Types } from "mongoose";
import { User } from "../../models";
import { AiError, askForJson, withModel } from "../ai/ai.gemini";
import { decryptPassword } from "../statements/statements.crypto";

/**
 * Whatever is reading the picture.
 *
 * One interface with the model behind it, so the part that knows what a
 * coupon is (perks.extract.ts) can be read, tested and argued with on its
 * own. Behind it is Gemini, with the user's own key - the same key and the
 * same choice of model the bill reader uses. It was a small model on the
 * server's own processor once, which held five gigabytes of memory all day
 * to read a few screenshots a week.
 */

export interface VisionRequest {
  image: Buffer;
  mimeType: string;
  /// The rules, kept apart from the picture so that words printed on a
  /// coupon are never taken for them.
  instruction: string;
  schema: Record<string, unknown>;
}

export interface VisionProvider {
  /// What to call it on screen when something goes wrong, so an error can
  /// say which model failed rather than "the model".
  readonly name: string;
  /// The model's answer as it gave it: JSON, as text.
  describe(request: VisionRequest): Promise<string>;
}

export class VisionUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VisionUnavailableError";
  }
}

export const NO_KEY = "Add a Gemini API key in Settings to read coupons from pictures.";

/**
 * How long to wait out a full quota. A free key allows a handful of
 * requests a minute, and a pile of twenty screenshots goes past that on
 * its own - but a minute later the same key works again.
 */
const QUOTA_WAITS_MS = [20_000, 45_000];

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The call to Gemini, so a test can stand in for it. */
type AskModel = (model: string, request: VisionRequest) => Promise<unknown>;

export class GeminiVision implements VisionProvider {
  readonly name = "Gemini";
  /// Set once waiting has not helped: the day's quota is gone, and every
  /// picture left in the pile would only wait for the same answer.
  private quotaGone = false;

  constructor(
    private readonly model: string | null,
    private readonly askModel: AskModel,
    private readonly waits: number[] = QUOTA_WAITS_MS
  ) {}

  async describe(request: VisionRequest): Promise<string> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        const { result } = await withModel(this.model, (candidate) => this.askModel(candidate, request));
        return JSON.stringify(result);
      } catch (error) {
        if (!(error instanceof AiError) || error.status !== 429) throw error;
        if (this.quotaGone || attempt >= this.waits.length) {
          this.quotaGone = true;
          throw error;
        }
        await pause(this.waits[attempt]);
      }
    }
  }
}

/**
 * The reader for this user, or null when they have given no Gemini key.
 *
 * Null rather than throwing: reading a picture is an extra way to add a
 * coupon and never the only one, so without a key the button hides rather
 * than breaking the page. `waits` is empty for somebody watching a spinner.
 */
export async function visionProviderFor(userId: Types.ObjectId, waits?: number[]): Promise<VisionProvider | null> {
  const user = await User.findById(userId).select("geminiApiKeyEnc geminiModel");
  const key = decryptPassword(user?.geminiApiKeyEnc);
  if (!user || !key) return null;

  return new GeminiVision(
    user.geminiModel ?? null,
    (model, request) =>
      askForJson<unknown>(
        key,
        model,
        request.instruction,
        "Read this picture.",
        request.schema,
        { mimeType: request.mimeType, data: request.image },
        // Transcription, not writing. The fields and the full text fit
        // easily; anything longer is a loop.
        { temperature: 0, maxOutputTokens: 4096 }
      ),
    waits
  );
}

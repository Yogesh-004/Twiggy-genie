export type ConfirmationIntent = 'confirm' | 'reject' | 'edit_or_other';

const REJECT_PATTERN =
  /^(?:no|nope|nah|cancel|stop|wait|hold on|never\s*mind|don'?t|do not|abort|nahi|mat karo)\b/i;

const EDIT_QUALIFIER_PATTERN =
  /\b(but|except|change|make it|add|remove|instead|replace|also|plus|minus|less|more|extra|only|without|address|deliver to|qty|quantity|two|three|four|five|2|3|4|5|ek|do|teen)\b/i;

const STANDALONE_CONFIRM_PATTERN =
  /^(?:yes|yeah|yep|yup|confirm|confirmed|confirm order|confirm the order|confirm it|place order|place the order|place it|do it|go ahead|proceed|book it|order it|approve|approved|ok,?\s*confirm|okay,?\s*confirm|looks good,?\s*(?:place|confirm|go ahead)|haan|ha|haan,?\s*confirm|yes,?\s*confirm(?:\s+(?:the\s+)?order)?|yes,?\s*please|yes,?\s*go ahead|yes,?\s*do it|yes,?\s*do that|yes,?\s*place(?:\s+the)?\s+order|yes,?\s*place it|confirm high[- ]value(?:\s+order)?|yes,?\s*i confirm)[!. ]*$/i;

/**
 * Deterministic application-level approval classifier.
 * An edit like "yes, but make it two" MUST return 'edit_or_other' so a new preview is generated.
 */
export function classifyConfirmation(message: string): ConfirmationIntent {
  const trimmed = message.trim();
  if (!trimmed) return 'edit_or_other';

  if (REJECT_PATTERN.test(trimmed)) {
    return 'reject';
  }

  // Exact standalone confirmations win first (e.g. "Yes, do it" must confirm,
  // even though it contains the edit-ish word "do").
  if (STANDALONE_CONFIRM_PATTERN.test(trimmed)) {
    return 'confirm';
  }

  // Reject compound statements containing modification qualifiers (e.g. "yes, but make it two")
  if (EDIT_QUALIFIER_PATTERN.test(trimmed)) {
    return 'edit_or_other';
  }

  return 'edit_or_other';
}

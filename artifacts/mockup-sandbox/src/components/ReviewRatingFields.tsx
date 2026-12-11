import { useId } from "react";
import { PSYCHIATRY_REVIEW_RATING_LABELS, PSYCHIATRY_REVIEW_RATINGS, type PsychiatryReviewRating } from "@workspace/api-zod";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

/**
 * The rating buttons and remark box shown when faculty or the HOD verify an entry.
 * The remark box is always shown; the rating only for entries that take one.
 * The rules themselves (rating required, remark required for "Below") live in psychiatryReviewIssue.
 */
export function ReviewRatingFields({ takesRating, rating, onRatingChange, remark, onRemarkChange, disabled, maxLength = 2000 }: {
  takesRating: boolean;
  rating: PsychiatryReviewRating;
  onRatingChange: (rating: PsychiatryReviewRating) => void;
  remark: string;
  onRemarkChange: (remark: string) => void;
  disabled?: boolean;
  maxLength?: number;
}) {
  const remarkId = useId();
  const ratingLabelId = useId();
  return (
    <div className="space-y-3">
      {takesRating && (
        <div className="space-y-1.5">
          <p id={ratingLabelId} className="text-sm font-semibold text-ink">Rating</p>
          <div role="radiogroup" aria-labelledby={ratingLabelId} className="grid grid-cols-3 gap-2">
            {PSYCHIATRY_REVIEW_RATINGS.map((value) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={rating === value}
                disabled={disabled}
                onClick={() => onRatingChange(value)}
                className={cn(
                  "min-h-11 rounded-xl border px-2 py-2 text-center text-xs font-semibold leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 sm:text-sm",
                  rating === value
                    ? value === "below" ? "border-terracotta bg-terracotta text-white" : "border-forest bg-forest text-white"
                    : "border-line-soft bg-white text-ink hover:bg-mist",
                )}
              >
                {PSYCHIATRY_REVIEW_RATING_LABELS[value]}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="space-y-1.5">
        <label htmlFor={remarkId} className="text-sm font-semibold text-ink">Remark</label>
        <Textarea
          id={remarkId}
          placeholder="Add a remark (optional)"
          className="min-h-20 rounded-xl border-line-soft bg-white focus-visible:border-forest"
          maxLength={maxLength}
          value={remark}
          disabled={disabled}
          onChange={(event) => onRemarkChange(event.target.value)}
        />
      </div>
    </div>
  );
}

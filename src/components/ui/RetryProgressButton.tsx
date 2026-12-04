import { useEffect, useRef, useState } from "react";

type RetryProgressButtonProps = {
  onRetry: (reportProgress: (percent: number) => void) => Promise<boolean | void>;
  label: string;
  title: string;
  successLabel: string;
  failureLabel: string;
  estimateLabel: string;
  className?: string;
  disabled?: boolean;
  showLabel?: boolean;
};

type RetryState = "idle" | "running" | "succeeded" | "failed";

/** A shared retry control that shows backend progress when available and a clearly labelled estimate otherwise. */
export default function RetryProgressButton({
  onRetry,
  label,
  title,
  successLabel,
  failureLabel,
  estimateLabel,
  className = "btn btn-sm btn-outline-danger text-nowrap",
  disabled = false,
  showLabel = true,
}: RetryProgressButtonProps) {
  const [state, setState] = useState<RetryState>("idle");
  const [progress, setProgress] = useState(0);
  const hasServerProgress = useRef(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedAt = useRef(0);

  useEffect(() => {
    if (state !== "running") return;
    const timer = setInterval(() => {
      if (hasServerProgress.current) return;
      const elapsed = Date.now() - startedAt.current;
      // This is only a visual estimate while a request is pending; it never claims completion.
      setProgress(Math.min(90, Math.floor(90 * (1 - Math.exp(-elapsed / 24_000)))));
    }, 350);
    return () => clearInterval(timer);
  }, [state]);

  useEffect(() => () => {
    if (resetTimer.current) clearTimeout(resetTimer.current);
  }, []);

  async function runRetry() {
    if (state === "running" || disabled) return;
    if (resetTimer.current) clearTimeout(resetTimer.current);
    hasServerProgress.current = false;
    startedAt.current = Date.now();
    setProgress(0);
    setState("running");
    try {
      const succeeded = await onRetry((value) => {
        if (!Number.isFinite(value)) return;
        hasServerProgress.current = true;
        setProgress(Math.max(0, Math.min(99, Math.round(value))));
      });
      if (succeeded !== false) setProgress(100);
      setState(succeeded === false ? "failed" : "succeeded");
      resetTimer.current = setTimeout(() => {
        setState("idle");
        setProgress(0);
      }, succeeded === false ? 2600 : 1600);
    } catch {
      setState("failed");
      resetTimer.current = setTimeout(() => {
        setState("idle");
        setProgress(0);
      }, 2600);
    }
  }

  const running = state === "running";
  const statusText = state === "succeeded"
    ? "100%"
    : state === "failed"
      ? failureLabel
      : `${progress}%`;
  const accessibleLabel = running
    ? `${label}: ${statusText}${hasServerProgress.current ? "" : ` (${estimateLabel})`}`
    : state === "succeeded"
      ? `${label}: ${successLabel}`
      : state === "failed"
        ? `${label}: ${failureLabel}`
        : label;
  const statusVariant = running ? "primary" : state === "succeeded" ? "success" : state === "failed" ? "danger" : null;
  const buttonClassName = statusVariant
    ? className.replace(/btn-outline-(?:danger|warning|primary|secondary|success)/, `btn-outline-${statusVariant}`)
    : className;
  const iconTone = state === "succeeded" ? "text-success" : state === "failed" ? "text-danger" : running ? "text-primary" : "";

  return (
    <button
      type="button"
      className={buttonClassName}
      onClick={() => void runRetry()}
      disabled={disabled || running}
      aria-busy={running}
      aria-label={accessibleLabel}
      title={running && !hasServerProgress.current ? `${title} - ${progress}% (${estimateLabel})` : title}
    >
      <i
        className={`bi ${running ? "bi-arrow-repeat spin" : state === "succeeded" ? "bi-check-circle-fill" : state === "failed" ? "bi-exclamation-circle-fill" : "bi-arrow-clockwise"} ${iconTone}${showLabel || running ? " me-1" : ""}`}
        aria-hidden="true"
      />
      {running
        ? <span aria-live="polite">{progress}%{!hasServerProgress.current && <small className="ms-1">{estimateLabel}</small>}</span>
        : state === "succeeded"
          ? <span aria-live="polite">{showLabel ? successLabel : "100%"}</span>
          : state === "failed"
            ? <span aria-live="polite">{showLabel ? failureLabel : "!"}</span>
            : showLabel && <span>{label}</span>}
    </button>
  );
}

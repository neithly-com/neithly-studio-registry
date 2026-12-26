import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** How many days before the end of the signed registry the maintainer is reminded. */
export const WARN_DAYS = 30;

/**
 * Days left of a signed `registry.json` (`{ payload, signature }`, the payload a JSON text holding
 * `validUntil`), rounded down; negative once past. Undefined when the file says no date. The
 * signature is not checked here: the tool does that, this only reminds.
 */
export function daysLeft(text: string, now: Date): number | undefined {
  try {
    const { payload } = JSON.parse(text) as { payload?: unknown };
    if (typeof payload !== "string") return undefined;
    const { validUntil } = JSON.parse(payload) as { validUntil?: unknown };
    if (typeof validUntil !== "string") return undefined;
    const end = new Date(validUntil).getTime();
    if (Number.isNaN(end)) return undefined;
    return Math.floor((end - now.getTime()) / 86_400_000);
  } catch {
    return undefined;
  }
}

/** The text of the reminder, or undefined when there is nothing to say yet. */
export function reminder(text: string, now: Date): { title: string; body: string } | undefined {
  const left = daysLeft(text, now);
  if (left === undefined || left > WARN_DAYS) return undefined;
  return {
    title: "Renew the signed registry of official extensions",
    body: [
      left < 0
        ? `The signed registry is past its date (${-left} days ago): installations show their official screens as "not rechecked" and accept nothing new.`
        : `The signed registry ends in ${left} days.`,
      "",
      "Renew it with the same command as the last signature, without `--add`, then commit the new `registry.json`:",
      "",
      "```",
      "node scripts/registry.ts sign --key <private key> --previous registry.json --days 180 --out registry.json",
      "```",
      "",
      "(`scripts/registry.ts` is in neithly-com/neithly-studio.)",
    ].join("\n"),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const text = readFileSync(process.argv[2] ?? "registry.json", "utf8");
  const found = reminder(text, new Date());
  if (found) console.log(JSON.stringify(found));
}

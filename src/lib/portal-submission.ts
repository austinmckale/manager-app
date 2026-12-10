export const photoGroups = [
  { value: "", label: "Not sure" },
  { value: "BEFORE", label: "Before" },
  { value: "DURING", label: "In progress" },
  { value: "AFTER", label: "After" },
] as const;

export type PhotoStage = (typeof photoGroups)[number]["value"];

export function portalSubmissionStatus(input: { voicePending: boolean; voiceFailed?: boolean }) {
  if (input.voiceFailed) return "Voice note needs attention";
  return input.voicePending ? "Processing your voice note" : "Received";
}

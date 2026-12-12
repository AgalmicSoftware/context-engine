export type PublicInterviewQuestion = {
  id: string;
  prompt: string;
  type: string;
  options: string[];
  singleSelect?: boolean;
  maxSelections?: number;
  scale?: { min: number; max: number; minLabel: string; maxLabel: string; step?: number };
  voiceCredits?: number;
};
export function normalizePublicInterviewQuestions(input: unknown, limit?: number): PublicInterviewQuestion[];

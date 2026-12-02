// The 18 strength/ability/quality rows shared by the student pre-counselling form (Q9)
// and the parent pre-counselling form (Q3) — same rows, different rating scale per form.
export const STRENGTH_ITEMS: { key: string; label: string }[] = [
  { key: "speaking", label: "Speaking or presenting in front of others" },
  { key: "writing", label: "Writing clearly (essays, stories, descriptions)" },
  { key: "creative", label: "Drawing, designing or making creative things" },
  { key: "original_ideas", label: "Coming up with original or unusual ideas" },
  { key: "maths_logic", label: "Solving maths or logic problems quickly" },
  { key: "analysis", label: "Analysing and understanding complex topics" },
  { key: "handson", label: "Fixing or building things with hands" },
  { key: "digital", label: "Using computers, gadgets or digital tools" },
  { key: "teamwork", label: "Making friends easily and working in teams" },
  { key: "empathy", label: "Understanding how others feel (empathy)" },
  { key: "sports", label: "Playing sports or physical coordination" },
  { key: "memory", label: "Remembering facts and details accurately" },
  { key: "persuasion", label: "Persuading or motivating others to follow an idea" },
  { key: "organising", label: "Organising work, notes and assignments neatly" },
  { key: "patterns", label: "Finding patterns and solving puzzles" },
  { key: "spatial", label: "Visualising shapes, maps, or objects in different positions" },
  {
    key: "risk_comfort",
    label: "Being comfortable trying something new even when success is uncertain",
  },
  { key: "initiative", label: "Taking initiative without being told what to do" },
];

// Class 11–12 forms add one row (19 total): academic decision-making confidence.
export const STRENGTH_ITEMS_11_12: { key: string; label: string }[] = [
  ...STRENGTH_ITEMS,
  { key: "academic_decisions", label: "Able to make decisions regarding academics with confidence" },
];

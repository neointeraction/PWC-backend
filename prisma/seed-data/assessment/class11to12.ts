import type { AssessmentQuestionSeed } from "../types.js";

// Source: "4/5/6.Class 1112_Assessment Tool_Questionnaire_{Science,Humanities,Commerce}.pdf"
// — 87 questions per stream: RIASEC 30 (5 per trait), Big Five 25, Aptitude 20, Cognitive &
// Decision Style 12 (adds Decision Confidence). The three streams share the structure,
// trait codes, presentation positions, reverse-keyed items and mirror pairs; only the
// wording of some Likert items and the whole aptitude set differ. Reverse-keyed items and
// mirror pairs live in the scoring config (scoring/config.ts → SCORING_KEYS_11_12), not here.
//
// Each stream is its own bank (AssessmentQuestion.cohort = "CLASS_11_12_<STREAM>") because
// (cohort, fieldKey / order / displayOrder) must be unique and every stream reuses Q1–Q87.

export type Stream11to12 = "SCIENCE" | "COMMERCE" | "HUMANITIES";
export const STREAMS_11_12: Stream11to12[] = ["SCIENCE", "COMMERCE", "HUMANITIES"];
export const bank11to12 = (stream: Stream11to12): string => `CLASS_11_12_${stream}`;

// Presentation position (the "(n)" prefix in the PDFs), by question number 1..87.
const POSITION: number[] = [
  16, 6, 26, 67, 46, 2, 12, 22, 69, 34, 8, 18, 29, 71, 74, 1, 11, 21, 73, 33, 4, 14, 49, 54, 51, 30, 9, 19, 75, 53,
  3, 13, 35, 24, 32, 5, 15, 25, 28, 70, 7, 23, 31, 47, 50, 17, 27, 48, 52, 72, 10, 20, 55, 66, 68,
  36, 40, 44, 58, 62, 37, 41, 45, 59, 63, 38, 42, 56, 60, 64, 39, 43, 57, 61, 65,
  76, 80, 84, 77, 81, 85, 78, 82, 86, 79, 83, 87,
];

interface Group {
  section: AssessmentQuestionSeed["section"];
  trait: string;
  prefix: string; // fieldKey prefix
  code: string; // trait-code letters
  count: number;
}

const GROUPS: Group[] = [
  { section: "RIASEC", trait: "REALISTIC", prefix: "riasec_realistic", code: "R", count: 5 },
  { section: "RIASEC", trait: "INVESTIGATIVE", prefix: "riasec_investigative", code: "I", count: 5 },
  { section: "RIASEC", trait: "ARTISTIC", prefix: "riasec_artistic", code: "A", count: 5 },
  { section: "RIASEC", trait: "SOCIAL", prefix: "riasec_social", code: "S", count: 5 },
  { section: "RIASEC", trait: "ENTERPRISING", prefix: "riasec_enterprising", code: "E", count: 5 },
  { section: "RIASEC", trait: "CONVENTIONAL", prefix: "riasec_conventional", code: "C", count: 5 },
  { section: "BIG_FIVE", trait: "OPENNESS", prefix: "bigfive_openness", code: "O", count: 5 },
  { section: "BIG_FIVE", trait: "CONSCIENTIOUSNESS", prefix: "bigfive_conscientiousness", code: "C", count: 5 },
  { section: "BIG_FIVE", trait: "EXTRAVERSION", prefix: "bigfive_extraversion", code: "E", count: 5 },
  { section: "BIG_FIVE", trait: "AGREEABLENESS", prefix: "bigfive_agreeableness", code: "AG", count: 5 },
  { section: "BIG_FIVE", trait: "EMOTIONAL_STABILITY", prefix: "bigfive_emotional_stability", code: "ES", count: 5 },
  { section: "APTITUDE", trait: "NUMERICAL", prefix: "aptitude_numerical", code: "NR", count: 5 },
  { section: "APTITUDE", trait: "VERBAL", prefix: "aptitude_verbal", code: "VR", count: 5 },
  { section: "APTITUDE", trait: "LOGICAL", prefix: "aptitude_logical", code: "LR", count: 5 },
  { section: "APTITUDE", trait: "SPATIAL", prefix: "aptitude_spatial", code: "SR", count: 5 },
  { section: "COGNITIVE", trait: "LEARNING_VELOCITY", prefix: "cognitive_learning_velocity", code: "LV", count: 3 },
  { section: "COGNITIVE", trait: "UNCERTAINTY_TOLERANCE", prefix: "cognitive_uncertainty_tolerance", code: "UT", count: 3 },
  { section: "COGNITIVE", trait: "AUTONOMY_PREFERENCE", prefix: "cognitive_autonomy_preference", code: "AP", count: 3 },
  { section: "COGNITIVE", trait: "DECISION_CONFIDENCE", prefix: "cognitive_decision_confidence", code: "DC", count: 3 },
];

// Aptitude difficulty/weight by item index within a trait (…1–…5).
const APTITUDE_TIERS: { difficulty: "EASY" | "MEDIUM" | "HARD"; weight: number }[] = [
  { difficulty: "EASY", weight: 1 },
  { difficulty: "EASY", weight: 1 },
  { difficulty: "MEDIUM", weight: 1.5 },
  { difficulty: "MEDIUM", weight: 1.5 },
  { difficulty: "HARD", weight: 2 },
];

// A Likert item's text, indexed by question number (Q1..Q55, Q76..Q87).
type LikertTexts = Record<number, string>;

interface AptitudeItem {
  text: string;
  options: [string, string, string, string];
  correct: "A" | "B" | "C" | "D";
}

// ---- Likert wording shared by all three streams ----
const COMMON: LikertTexts = {
  9: "I do not prefer finding answers through research and data, that require analytical thinking.",
  14: "I rarely find creative or design-oriented tasks interesting — I prefer structured, numbers-based work.",
  17: "I find it enjoyable to teach, counsel or guide others, even in informal settings / occasions.",
  24: "I prefer to follow instructions rather than take charge or make decisions.",
  27: "I prefer following clear procedures and guidelines, rather than making things up or improving as I go.",
  28: "I feel comfortable in structured or organised environments, where my responsibilities and tasks are clearly defined.",
  29: "I find it difficult or frustrating to work with established rules, regulatory frameworks, or standard operating procedures.",
  30: "I pay close attention to detail and take accuracy or perfection seriously.",
  31: "I enjoy exploring new ideas, topics or areas of knowledge, even when they are not related to my studies.",
  34: "I prefer sticking to topics and activities, I already know well rather than venturing into new and uncertain ones.",
  36: "I plan my work ahead of time and follow through on tasks, even when they get tedious or difficult or even when no one is watching.",
  37: "I plan my work carefully before beginning, rather than jumping in immediately.",
  38: "I set goals for myself and work systematically towards achieving them. I am disciplined about my habits.",
  39: "I often leave tasks till the last minute and find it hard to stick to a schedule or plan.",
  40: "I struggle to maintain consistency when a task requires sustained effort over time.",
  43: "I prefer working and spending time with others rather than alone.",
  44: "I find social gatherings draining and often prefer to spend time alone or with just one or two people.",
  45: "I avoid whenever possible social interactions like family celebrations, birthday events, parties, exhibitions, etc.",
  46: "I genuinely care about the wellbeing of others and go out of my way to help.",
  47: "I try to understand others' perspectives, even when I disagree with them.",
  48: "I genuinely enjoy cooperating and collaborating with others, even when it means adjusting my own ideas.",
  49: "I tend to argue my point stubbornly during disagreements, and find it hard to see the other person's perspective.",
  51: "I remain calm and composed in stressful or high-pressure situations, like exams, presentations, competitions or conflicts, without panicking.",
  52: "I recover quickly after setbacks, failures or disappointments, and get back to normal fairly fast.",
  53: "I am able to manage my emotions effectively without letting them affect my work.",
  54: "I frequently feel anxious or overwhelmed when faced with academic or personal pressure.",
  55: "I tend to lose my emotional balance or control, when things do not go as planned.",
  78: "I find it hard to adapt when methods or processes change — I need a lot of time to adjust to new ways of doing things.",
  79: "I am comfortable starting something when I don't know exactly how it will turn out — uncertainty feels like an opportunity to me.",
  80: "When facing a tough decision with incomplete information, I can make a call and move forward without waiting forever.",
  81: "I feel paralysed or very anxious when there is no clear plan, or when the outcome of my actions is unpredictable.",
  82: "I prefer working independently on projects, where I decide how to approach the task, rather than following someone else's instructions step by step.",
  83: "I enjoy taking ownership of outcomes — if something goes wrong in my work, I prefer to figure it out on my own rather than immediately asking for help.",
  84: "I feel more confident and produce better results when someone gives me detailed guidance and checks on my progress regularly, rather than leaving me to work alone.",
  85: "When I make a decision, I stand by it even when others question it — as long as I believe it is right.",
  86: "I trust my own judgement when choosing between two equally reasonable options.",
  87: "I often doubt myself after making a decision and wish I had chosen differently.",
};

// ---- Stream-specific Likert wording ----
const SCIENCE_LIKERT: LikertTexts = {
  1: "I enjoy working with lab instruments, scientific equipment, or data-logging tools — understanding how apparatus works excites me.",
  2: "I prefer doing hands-on tasks like conducting experiments, field measurements, or building models, rather than sitting at a desk for long periods or all day.",
  3: "I like working with structured experimental data, scientific measurements, or technical systems and finding results make me very satisfying.",
  4: "I find working with data, tools, and processes more satisfying than engaging with people or abstract science concepts.",
  5: "I find solving practical scientific or technical problems more satisfying than conceptual discussions or meeting people.",
  6: 'I love asking "why" and trying to understand the science or logic behind phenomena I observe in nature or in the lab.',
  7: "I enjoy analysing experimental data, research findings, or scientific case studies that require careful logical thinking.",
  8: "I like reading or watching about new scientific discoveries, research breakthroughs, or technological innovations to understand how the world works.",
  10: "I enjoy exploring topics like quantum physics, genetic engineering, organic chemistry, or applied mathematics in depth.",
  11: "I enjoy creating things — whether designing science experiments, illustrating scientific concepts, or finding creative approaches to a research problem.",
  12: "I often find innovative or unconventional ways to explain scientific ideas, design an experiment, or present research findings.",
  13: "I feel drawn to careers that combine creativity with science — like science journalism, product design, scientific illustration, or research innovation.",
  15: "I enjoy approaching scientific problems without a fixed formula — experimenting with new models or strategies.",
  16: "I enjoy helping peers understand difficult science concepts like thermodynamics, organic reactions, or genetics — explaining things comes naturally to me.",
  18: "I like careers that involve understanding and serving people through science — like medicine, public health, environmental counselling, or science education.",
  19: "I find it difficult or uncomfortable to stay for long hours, interacting with people, even in a science or team setting.",
  20: "I prefer careers that involve working with and understanding people, over roles focused on data, systems, or processes.",
  21: "I enjoy taking charge of situations — leading a science project, organising a research team, driving a group towards a scientific goal, or presenting findings.",
  22: "I like persuading or convincing people — pitching a research idea, presenting at a science fair, or advocating for a scientific viewpoint.",
  23: "I get excited thinking about starting my own research initiative, science club, technology venture or creating something from scratch, doing something new.",
  25: "I am motivated by competition and achieving measurable results — rankings in olympiads, winning competitions, publication milestones, or research outcomes.",
  26: "I like organising data, maintaining records and following systematic procedures. It gives me satisfaction.",
  32: "I enjoy trying new and different learning experiences. I would rather explore the unknown than stick to familiar routine works.",
  33: "I find myself curious about cutting-edge scientific research, emerging technologies, and how science shapes our world and society.",
  35: "I rarely get inspired by abstract scientific theories or philosophical aspects of science, rather I prefer practical, concrete tasks instead.",
  41: "I feel energized and comfortable in group discussions, scientific competitions, or collaborative team projects — I enjoy meeting new people and striking up conversations.",
  42: "I enjoy presenting research findings, scientific arguments, project work, or arguments in class discussions, debates, or competitions.",
  50: "I find it difficult to show empathy to people I disagree with.",
  76: "When I encounter a new scientific concept, theorem, or research finding, I pick it up quickly and enjoy the challenge of learning something unfamiliar.",
  77: "When I encounter a new scientific concept, I find ways to connect it with what I already know.",
};

const COMMERCE_LIKERT: LikertTexts = {
  1: "I enjoy working with financial tools, accounting software, or spreadsheets — understanding how systems work excites me.",
  2: "I prefer doing hands-on tasks like preparing reports, managing records, or running office operations, rather than sitting at a desk for long periods or all day.",
  3: "I like working with structured data, financial statements, or business systems and finding results make me very satisfying.",
  4: "I find working with data, tools, and processes more satisfying than engaging with people or abstract business concepts.",
  5: "I find solving practical business or financial problems more satisfying than conceptual discussions or meeting people.",
  6: 'I love asking "why" and trying to understand the logic behind market trends, economic events, or business decisions.',
  7: "I enjoy analysing financial data, business cases, or economic reports that require careful logical thinking.",
  8: "I like reading or watching about business news, economic developments, or financial innovations to understand how markets work.",
  10: "I enjoy exploring topics like investment strategies, economic theory, or corporate finance in depth.",
  11: "I enjoy creating things — whether designing marketing campaigns, crafting brand stories, or finding creative business solutions.",
  12: "I often find innovative or unconventional ways to present business ideas, pitch a product, or solve a commercial problem.",
  13: "I feel drawn to careers that combine creativity with business — like advertising, brand management, or entrepreneurship.",
  15: "I enjoy approaching business problems without a fixed formula — experimenting with new models or strategies.",
  16: "I enjoy helping peers understand business concepts like accounting, economics, or finance — explaining things comes naturally to me.",
  18: "I like careers that involve understanding and serving people — like HR, customer relations, or financial advisory.",
  19: "I find it difficult or uncomfortable to stay for long hours interacting with people.",
  20: "I prefer careers that involve working with and understanding people, over roles focused on data, systems, or processes.",
  21: "I enjoy taking charge of situations — leading a business project, organising a commerce event, driving a team towards a goal or coming up with plans.",
  22: "I like persuading or convincing people — pitching a business idea, negotiating a deal, or advocating for a point of view.",
  23: "I get excited thinking about starting my own, or creating something from scratch, doing something new.",
  25: "I am motivated by competition and achieving measurable results — targets, revenues, rankings, or competitive outcomes.",
  26: "I like organising data, financial data, maintaining records, and following systematic procedures. It gives me satisfaction.",
  32: "I enjoy trying new and different business experiences — I would rather explore the unknown than stick to familiar routine works.",
  33: "I find myself curious about business trends, global markets, economic theories, and how commerce shapes society.",
  35: "I rarely get inspired by abstract or economic or business theories, rather I prefer practical, concrete tasks instead.",
  41: "I feel energized and comfortable in group discussions, business competitions, or collaborative team projects — I enjoy meeting new people and striking up conversations.",
  42: "I enjoy presenting ideas, business plans, or arguments in class discussions, debates, or competitions.",
  50: "I find it difficult to show empathy to people I disagree with.",
  76: "When I encounter a new business concept, financial regulation, or market development, I pick it up quickly and enjoy the challenge of learning something unfamiliar.",
  77: "When I encounter a new business concept, I find ways to connect it with what I already know.",
};

const HUMANITIES_LIKERT: LikertTexts = {
  1: "I enjoy doing practical fieldwork — visiting communities, conducting surveys, or gathering real-world information about society.",
  2: "I prefer doing hands-on tasks like documentation, field research, or community activities, rather than sitting at a desk for long periods or all day.",
  3: "I like working with structured data, tools — interview guides, questionnaires, or archival records — and find organising research materials very satisfying.",
  4: "I find working with physical materials, documents, or practical tools more satisfying than engaging with people or abstract ideas.",
  5: "I find practical, tangible tasks more rewarding than exploring abstract social theories, philosophical arguments, or creative expression.",
  6: 'I love asking "why" and trying to understand the logic behind the root causes of social events, historical decisions, or political movements.',
  7: "I enjoy analysing research data, case studies, or social issues that require careful logical thinking.",
  8: "I like reading about history, social science research, political systems, or cultural studies to understand how society works.",
  10: "I enjoy exploring topics in depth — topics like psychology, sociology, political theory, or international relations fascinate me.",
  11: "I enjoy creating things — whether writing essays, telling stories, making visual art, or expressing ideas through media.",
  12: "I often find innovative or unconventional ways to communicate complex ideas — through writing, visual media, or storytelling.",
  13: "I feel drawn to careers that let me be expressive — like journalism, literature, filmmaking, design, or social advocacy.",
  15: "I enjoy working on open-ended tasks where I can shape my own narrative or approach — rigid formats feel limiting to me.",
  16: "I enjoy helping friends or classmates work through personal challenges — listening, advising, and supporting comes naturally to me.",
  18: "I like careers that involve understanding and serving people — like social work, counselling, teaching, or public service.",
  19: "I find it difficult or uncomfortable to stay for long hours interacting with people.",
  20: "I prefer careers that involve working with and understanding people or communities, over roles focused on data, systems, or processes.",
  21: "I enjoy taking charge of situations — leading student clubs, advocating for a cause, organising events, or driving community initiatives, driving them towards a goal or coming up with plans.",
  22: "I like persuading or convincing people — through debate, public speaking, journalism, or advocacy for ideas I believe in.",
  23: "I get excited thinking about creating impact — launching a social initiative, awareness campaign, or community project from scratch, doing something new.",
  25: "I am motivated by competition and achieving measurable results — changing mindsets, driving social change, or achieving recognition.",
  26: "I like organising information, maintaining records, and following systematic procedures in research or administrative tasks.",
  32: "I enjoy approaching social or cultural questions in unconventional ways — I prefer fresh perspectives over standard interpretations.",
  33: "I am genuinely curious about different cultures, societies, political systems, and philosophical ways of understanding the world.",
  35: "I rarely get inspired by abstract theories or deep humanistic questions — I prefer practical, concrete tasks instead.",
  41: "I feel energized and comfortable in group discussions, business competitions, or collaborative team projects — I enjoy meeting new people and striking up conversations.",
  42: "I enjoy presenting ideas, plans, or arguments in class discussions, debates, or competitions.",
  50: "I find it difficult to show empathy to people I disagree with or those who think very differently from me.",
  76: "When I encounter a new social theory, historical perspective, or cultural framework, I pick it up quickly and enjoy mastering unfamiliar ideas.",
  77: "When I learn a new idea in sociology, history, or psychology, I naturally connect it with what I already know to build a richer understanding.",
};

// ---- Aptitude (Q56–Q75, in order) ----
// Shared by Science and Commerce (spatial set + the two repeated numerical/verbal items).
const SHARED_SPATIAL: AptitudeItem[] = [
  { text: "A square piece of paper is folded in half horizontally (top over bottom), then folded again in half vertically (left over right). A hole is punched in the top-right corner of the folded piece. How many holes appear when the paper is fully unfolded ?", options: ["1", "2", "4", "8"], correct: "C" },
  { text: "How many faces does a cube have ?", options: ["4", "6", "8", "12"], correct: "B" },
  { text: "A clock shows 3:00. If the minute hand rotates 90° clockwise, what time does it show ?", options: ["3:10", "3:15", "3:20", "3:30"], correct: "B" },
  { text: "Which of the following 3D shapes has only 1 curved surface and 2 flat circular faces ?", options: ["Sphere", "Cone", "Cylinder", "Cuboid"], correct: "C" },
  { text: "Imagine you are standing inside a hollow cube, looking at the wall directly in front of you. If you rotate 90° to your right and then tilt your head 90° upward, which original face of the cube are you now looking at ?", options: ["The left face", "The bottom face", "The top face", "The right face"], correct: "C" },
];

const SCIENCE_APTITUDE: AptitudeItem[] = [
  { text: "A car travels 150 km at a constant speed of 50 km/h. How long does the journey take ?", options: ["2 hours", "2.5 hours", "3 hours", "4 hours"], correct: "C" },
  { text: "Simple interest on Rs. 5,000 at 8% per annum for 3 years is ?", options: ["Rs 1000", "Rs 1200", "Rs 1500", "Rs 2000"], correct: "B" },
  { text: "A metal block has a mass of 500 g and a volume of 250 cm³. What is its density ?", options: ["1 g/cm³", "2 g/cm³", "1.5 g/cm³", "2.5 g/cm³"], correct: "B" },
  { text: "In a germination experiment, 150 out of 200 seeds sprouted. What percentage of seeds germinated ?", options: ["65%", "70%", "75%", "80%"], correct: "C" },
  { text: "A radioactive substance has a half-life of 10 years. A sample starts with 800 g. How much of the substance remains after 30 years ?", options: ["50g", "100g", "150g", "200g"], correct: "B" },
  { text: "Choose the word similar in meaning to : ELOQUENT", options: ["Clumsy", "Articulate", "Silent", "Confused"], correct: "B" },
  { text: "Choose the word that is opposite in meaning to : DILIGENT", options: ["Hardworking", "Careful", "Lazy", "Alternative"], correct: "C" },
  { text: "Read the passage and answer : ' Scientists grew identical plants under blue light and red light. After four weeks, plants under blue light were significantly taller, though both sets received the same amount of water and nutrients.' What can be most logically inferred ?", options: ["Plant growth depends only on water and nutrients.", "The colour of light affects the rate of plant growth.", "Red light is harmful to plant health.", "Both groups of plants grew at the same rate."], correct: "B" },
  { text: 'Read: " All mammals are warm-blooded. A whale is a mammal. Therefore, a whale is warm-blooded." This argument is :', options: ["Valid — the conclusion follows logically from the premises.", "Invalid — whales live in water, so the rule does not apply.", "Valid — but only because whales are large animals.", "Invalid — warm-blooded animals cannot live in cold oceans."], correct: "A" },
  { text: 'Read the passage: "A region\'s average temperature rose by 2 °C over 50 years. During the same period, glacier coverage in the region fell by 40% and crop yields dropped by 15%." Which statement is most logically supported ?', options: ["Falling crop yields caused the rise in temperature.", "Rising temperatures contributed to both glacial retreat and reduced crop yields.", "Glaciers melting caused the temperature to rise.", "Crop yield changes are unrelated to climate in this region."], correct: "B" },
  { text: "What comes next in the sequence: 3, 6, 12, 24, ___?", options: ["36", "48", "42", "32"], correct: "B" },
  { text: "If all viruses need a host cell to reproduce, and organism X needs a host cell to reproduce, which of the following must be true ?", options: ["X is definitely a virus.", "All organisms that need host cells are viruses.", "X may or may not be a virus.", "X does not need a host cell to reproduce."], correct: "C" },
  { text: "Five elements — P, Q, R, S, T — are ranked by atomic mass. Q has a greater atomic mass than P. S has a greater atomic mass than R but less than T. P has a greater atomic mass than R. Which element has the lowest atomic mass ?", options: ["P", "Q", "R", "S"], correct: "C" },
  // The Science answer key prints "A) TUPSO", but option A reads TUPSN (CLOUD→DMPVE shifts +1,
  // so STORM→TUPSN, as the Commerce key states) — option A is the intended answer.
  { text: "If CLOUD is coded as DMPVE, what is the code for STORM?", options: ["TUPSN", "TUQSO", "TQPSO", "TURPN"], correct: "A" },
  { text: "Five students — A, B, C, D, E — scored different marks in a science olympiad. B scored more than D. A scored less than E but more than C. D scored more than A. E scored more than B. Who scored the highest ?", options: ["A", "B", "D", "E"], correct: "D" },
  ...SHARED_SPATIAL,
];

const COMMERCE_APTITUDE: AptitudeItem[] = [
  { text: "If a shopkeeper buys 12 pens for ₹60 and sells them at ₹7 each, what is his total profit ?", options: ["₹12", "₹24", "₹18", "₹30"], correct: "B" },
  { text: "Simple interest on Rs. 5,000 at 8% per annum for 3 years is ?", options: ["Rs 1000", "Rs 1200", "Rs 1500", "Rs 2000"], correct: "B" },
  { text: "A business earns a profit of 20% on cost price. If the cost price is Rs. 12,500, what is the selling price ?", options: ["Rs. 14,500", "Rs. 15,000", "Rs. 15,500", "Rs. 16,000"], correct: "B" },
  { text: "GST of 18% is charged on a product priced at Rs. 2,200 (before tax). What is the final amount payable ?", options: ["Rs 2496", "Rs 2536", "Rs 2596", "Rs 2640"], correct: "C" },
  { text: "A firm invested Rs. 50,000 at 10% compound interest per annum. What is the amount after 2 years ?", options: ["Rs 59,000", "Rs 60,000", "Rs 60,500", "Rs 61,000"], correct: "C" },
  { text: "Choose the word similar in meaning to : ELOQUENT", options: ["Clumsy", "Articulate", "Silent", "Confused"], correct: "B" },
  { text: "Choose the word that is opposite in meaning to : DILIGENT", options: ["Hardworking", "Careful", "Lazy", "Alternative"], correct: "C" },
  { text: "Read the passage and answer : 'A startup launched with great buzz but had no clear monetisation plan. Within 18 months, it ran out of investor funding.' What can be most logically inferred ?", options: ["The startup had poor marketing strategies.", "Without a revenue model, even well-funded startups can fail.", "Investors made a poor decision to fund the startup.", "The startup needed more social media presence."], correct: "B" },
  { text: 'Read: "All profitable companies manage costs well. Firm X manages costs well. Therefore, Firm X is profitable." This argument is :', options: ["Valid — Firm X must be profitable.", "Invalid — managing costs well does not guarantee profitability.", "Valid — it follows from basic accounting logic.", "Invalid — profitability depends only on revenue."], correct: "B" },
  { text: 'Read the passage: " A country reduced import duties on electronics. Domestic electronics manufacturers reported a 30% drop in sales. Consumer electronics prices fell by 20%." Which statement is most logically supported ?', options: ["Import duty reduction always benefits domestic manufacturers.", "Consumers benefited from lower prices, but domestic manufacturers faced pressure.", "The government made an error in reducing duties.", "Domestic manufacturers should exit the electronics sector."], correct: "B" },
  { text: "What comes next in the sequence: 3, 6, 12, 24, ___?", options: ["36", "48", "42", "32"], correct: "B" },
  { text: "If all CA students study Accountancy, and Priya studies Accountancy, which must be true ?", options: ["Priya is a CA student.", "All Accountancy students become CAs.", "Priya may or may not be a CA student.", "Priya does not study Accountancy."], correct: "C" },
  { text: "Five companies — P, Q, R, S, T — are ranked by revenue. Q earns more than P. S earns more than R but less than T. P earns more than R. Which company has the lowest revenue ?", options: ["P", "Q", "R", "S"], correct: "C" },
  { text: "If CLOUD is coded as DMPVE, what is the code for STORM?", options: ["TUPSN", "TUQSO", "TQPSO", "TURPN"], correct: "A" },
  { text: "Five friends — A, B, C, D, E — scored different marks. B scored more than D. A scored less than E but more than C. D scored more than A. E scored more than B. Who scored the highest ?", options: ["A", "B", "D", "E"], correct: "D" },
  ...SHARED_SPATIAL,
];

const HUMANITIES_APTITUDE: AptitudeItem[] = [
  { text: "In a survey of 200 students, 45% preferred History as their favourite subject. How many students is that ?", options: ["80", "85", "90", "95"], correct: "C" },
  { text: "A district has a population of 4,50,000 and an area of 900 sq km. What is the population density (per sq km) ?", options: ["400", "450", "500", "550"], correct: "C" },
  { text: "Between 2001 and 2011, a state's literacy rate rose from 64% to 80%. If the population in 2011 was 50 lakh, how many people were literate ?", options: ["32 lakh", "36 lakh", "38 lakh", "40 lakh"], correct: "D" },
  { text: "A researcher conducted interviews over 5 days: 12, 18, 15, 20, and 10 interviews. What is the average number of interviews per day ?", options: ["14", "15", "16", "17"], correct: "B" },
  { text: "In an election, Candidate A received 48% of 2,50,000 valid votes. Candidate B received 37% and Candidate C the rest. By how many votes did A beat B ?", options: ["22,500", "25,000", "27,500", "30,000"], correct: "C" },
  { text: "Choose the word closest in meaning to: EMPATHY", options: ["Indifference", "Understanding others' feelings", "Sympathy mixed with pity", "Emotional detachment"], correct: "B" },
  { text: "Choose the word that is opposite in meaning to : OPPRESSION", options: ["Authority", "Governance", "Liberation", "Power"], correct: "C" },
  { text: "Read the passage and answer : 'A tribal community in a forest region was relocated to make way for a dam. Although they received compensation, within a decade they reported higher rates of unemployment and social disintegration.' What can be most logically inferred ?", options: ["Compensation is always sufficient to handle displacement.", "Economic compensation alone may not restore a community's social and cultural fabric.", "The dam project was poorly planned.", "Tribal communities are unable to adapt to new environments."], correct: "B" },
  { text: 'Read: "All democracies hold free elections. Country X holds free elections. Therefore, Country X is a democracy." This argument is :', options: ["Valid — Country X must be a democracy.", "Invalid — holding elections alone does not define a democracy.", "Valid — elections are the defining feature of democracy.", "Invalid — democracies do not always have elections."], correct: "B" },
  { text: 'Read the passage: "In the early 20th century, urbanisation in India accelerated. Simultaneously, joint family systems began weakening and individualism grew. Sociologists debated whether urbanisation caused the breakdown of joint families." Which statement is most logically supported ?', options: ["Urbanisation directly and solely caused the breakdown of joint families.", "Urbanisation coincided with changes in family structure, but causation cannot be confirmed from this alone.", "Joint families were already weakening before urbanisation began.", "Sociologists concluded that urbanisation was irrelevant to family structure."], correct: "B" },
  { text: "What comes next in the sequence: 1, 4, 9, 16, ___ ?", options: ["20", "22", "25", "30"], correct: "C" },
  { text: "If all journalists investigate stories, and Meera investigates stories, which must be true ?", options: ["Meera is a journalist.", "All story investigators are journalists.", "Meera may or may not be a journalist.", "Meera does not work in media."], correct: "C" },
  { text: "Five social movements — P, Q, R, S, T — are ranked by their historical impact. Q had more impact than P. S had more impact than R but less than T. P had more impact than R. Which had the least impact ?", options: ["P", "Q", "R", "S"], correct: "C" },
  { text: "If RIGHTS is coded as SJHIUT, what is the code for POLICY ?", options: ["QPMJDZ", "QPMJDX", "QPLJDZ", "RPMJDZ"], correct: "A" },
  { text: "Five authors — A, B, C, D, E — are ranked by literary influence. B ranked higher than D. A ranked lower than E but higher than C. D ranked higher than A. E ranked higher than B. Who ranked first ?", options: ["A", "B", "D", "E"], correct: "D" },
  { text: "On a timeline from 1900 to 2000, an event is marked at the midpoint. What year does it represent ?", options: ["1940", "1945", "1950", "1955"], correct: "C" },
  { text: "A classroom seating plan shows 5 rows and 6 columns of desks. How many desks are there in total ?", options: ["24", "28", "30", "36"], correct: "C" },
  { text: "A sociogram shows that Person A is connected to B and C. B is connected to D. C is connected to D and E. How many direct connections does Person D have ?", options: ["1", "2", "3", "4"], correct: "B" },
  { text: "On a map, 1 cm represents 50 km. Two cities are 7.5 cm apart on the map. What is the actual distance between them ?", options: ["325 km", "350 km", "375 km", "400 km"], correct: "C" },
  { text: "A Venn diagram shows Circle A (Science students), Circle B (Arts students), and Circle C (Sports students). The number of students in exactly two circles is as follows: A and B only (not C) = 15, B and C only (not A) = 10, A and C only (not B) = 12. Additionally, 5 students are in all three circles. How many students are in exactly two circles?", options: ["27", "30", "32", "37"], correct: "D" },
];

const BANKS: Record<Stream11to12, { likert: LikertTexts; aptitude: AptitudeItem[] }> = {
  SCIENCE: { likert: { ...COMMON, ...SCIENCE_LIKERT }, aptitude: SCIENCE_APTITUDE },
  COMMERCE: { likert: { ...COMMON, ...COMMERCE_LIKERT }, aptitude: COMMERCE_APTITUDE },
  HUMANITIES: { likert: { ...COMMON, ...HUMANITIES_LIKERT }, aptitude: HUMANITIES_APTITUDE },
};

const NOT_SURE = { value: "E", label: "E. Not sure" };

function buildBank(stream: Stream11to12): AssessmentQuestionSeed[] {
  const { likert, aptitude } = BANKS[stream];
  const questions: AssessmentQuestionSeed[] = [];
  let n = 0; // 1-based question number
  for (const group of GROUPS) {
    for (let i = 1; i <= group.count; i++) {
      n += 1;
      const traitCode = `${group.code}${i}`;
      const base = {
        section: group.section,
        order: n,
        displayOrder: POSITION[n - 1]!,
        questionCode: `Q${n}`,
        fieldKey: `${group.prefix}_${traitCode.toLowerCase()}`,
        trait: group.trait,
        traitCode,
      };
      if (group.section === "APTITUDE") {
        const item = aptitude[n - 56]!;
        const tier = APTITUDE_TIERS[i - 1]!;
        questions.push({
          ...base,
          format: "MCQ_SINGLE",
          questionText: item.text,
          options: [
            ...item.options.map((label, k) => ({ value: "ABCD"[k]!, label: `${"ABCD"[k]}. ${label}` })),
            NOT_SURE,
          ],
          difficulty: tier.difficulty,
          weight: tier.weight,
          correctOption: item.correct,
        });
      } else {
        const text = likert[n];
        if (!text) throw new Error(`Missing ${stream} Likert text for Q${n}`);
        questions.push({ ...base, format: "LIKERT_5", questionText: text });
      }
    }
  }
  if (n !== 87 || new Set(POSITION).size !== 87) throw new Error("Class 11-12 bank must have 87 unique positions");
  return questions;
}

export const class11to12AssessmentBanks: Record<Stream11to12, AssessmentQuestionSeed[]> = {
  SCIENCE: buildBank("SCIENCE"),
  COMMERCE: buildBank("COMMERCE"),
  HUMANITIES: buildBank("HUMANITIES"),
};

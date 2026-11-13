// node agent/lab/gen-personas.js [--model <id>]
// Generates the fixed persona pool once (100 personas, 5 cached OpenRouter calls of 20) into agent/lab/personas.json.
// Segments are interleaved so that any first-N subset is a balanced mix. Rerunning replays from the cache.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../../lib/env.js';
import { chat, MODELS } from '../../lib/openrouter.js';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'personas.json');
const args = process.argv.slice(2);
const model = args.includes('--model') ? args[args.indexOf('--model') + 1] : MODELS.text;

const SEGMENTS = [
  'Trail and mountain runners (intermediate to advanced) who run several times a week, care about grip, weight, durability and exact sizing; most are comparing or ready to buy.',
  'Beginner and casual city runners (park runs, first 5k/10k, running for health or weight loss); unsure about sizes and what they need, price-conscious, easily confused by jargon.',
  'Hikers and outdoor weekenders (Carpathian day hikes, camping, families with kids) who need jackets, layers, backpacks and bottles; often comparing options over several visits.',
  'Occasional shoppers: gift buyers (for a partner, child or parent), people aged 50+, small-town and rural shoppers, low tech-savviness, many prefer cash on delivery (ramburs) and want clear delivery and return terms.',
  'Skeptical and bargain-hunting shoppers: compare with large marketplaces and chain stores, distrust small unknown shops, abandon over shipping costs or unclear returns; many are just browsing and not ready to buy.',
];

const S = { type: 'string' };
const PERSONA = {
  type: 'object', additionalProperties: false,
  required: ['name', 'age', 'gender', 'city', 'location_type', 'occupation', 'income', 'activity', 'experience', 'shopping_frequency', 'price_sensitivity', 'research_style', 'trusts', 'goals', 'pain_points', 'arrived_from', 'looking_for', 'readiness', 'time_pressure', 'personality'],
  properties: {
    name: { ...S, description: 'Romanian first name and last initial, e.g. "Ioana P."' },
    age: { type: 'integer' },
    gender: { type: 'string', enum: ['female', 'male'] },
    city: S,
    location_type: { type: 'string', enum: ['bucharest', 'large_city', 'small_town', 'rural'] },
    occupation: S,
    income: { type: 'string', enum: ['low', 'middle', 'high'] },
    activity: { ...S, description: 'What they do outdoors and how often' },
    experience: { type: 'string', enum: ['none', 'beginner', 'intermediate', 'advanced'] },
    shopping_frequency: { ...S, description: 'How often they buy sports/outdoor gear online' },
    price_sensitivity: { type: 'string', enum: ['low', 'medium', 'high'] },
    research_style: { ...S, description: 'How they decide: reviews, specs, friends, quick impulse, comparing tabs...' },
    trusts: { ...S, description: 'What makes them trust (or distrust) a small online shop' },
    goals: { type: 'array', items: S, description: '2-3 concrete goals for this purchase or visit' },
    pain_points: { type: 'array', items: S, description: '2-3 concrete frustrations with online shops' },
    arrived_from: { ...S, description: 'How this session started, e.g. Instagram ad, Google search, friend link' },
    looking_for: { ...S, description: 'What they hope to find in this session' },
    readiness: { type: 'string', enum: ['just_browsing', 'comparing', 'ready_to_buy'] },
    time_pressure: { ...S, description: 'e.g. on a lunch break, relaxed evening, needs it before a race on Saturday' },
    personality: { ...S, description: 'One short sentence' },
  },
};
const SCHEMA = { type: 'object', additionalProperties: false, required: ['personas'], properties: { personas: { type: 'array', items: PERSONA } } };

async function segment(desc, i) {
  const r = await chat({
    model, schema: SCHEMA, temperature: 0, max_tokens: 12000, cacheTag: 'lab-personas-v1',
    messages: [
      { role: 'system', content: 'You create realistic, diverse synthetic shopper personas for user research. Avoid stereotypes and caricatures; vary ages, genders, cities, incomes and attitudes. Write all fields in English except names and city names.' },
      { role: 'user', content: `Create exactly 20 distinct personas of Romanian online shoppers who might visit a small independent Romanian online shop selling running and outdoor gear (trail and road running shoes, technical clothing, backpacks, bottles, caps; prices roughly 60-600 RON).

Segment ${i + 1} of 5: ${desc}

Across the 20, include a realistic mix of readiness: roughly a third just browsing, a third comparing, a third ready to buy (follow the segment description if it says otherwise). Make goals and pain points concrete and specific to this person (e.g. "needs wide-fit shoes for a 21 km trail race in May", not "wants good products").` },
    ],
  });
  if (!r.json?.personas?.length) throw new Error(`segment ${i + 1}: no personas returned (${r.content.slice(0, 200)})`);
  return { personas: r.json.personas.slice(0, 20), cost: r.cost_usd ?? 0 };
}

const results = await Promise.all(SEGMENTS.map(segment));
const personas = [];
for (let k = 0; k < 20; k++) for (let s = 0; s < SEGMENTS.length; s++) {
  const p = results[s].personas[k];
  if (p) personas.push({ id: `p${String(personas.length + 1).padStart(3, '0')}`, segment: s + 1, ...p });
}
const cost = results.reduce((a, r) => a + r.cost, 0);
fs.writeFileSync(OUT, JSON.stringify({ generated_at: new Date().toISOString(), model, segments: SEGMENTS, count: personas.length, personas }, null, 2) + '\n');
const tally = (k) => personas.reduce((m, p) => ((m[p[k]] = (m[p[k]] ?? 0) + 1), m), {});
console.log(`wrote ${personas.length} personas to ${path.relative(process.cwd(), OUT)} (model ${model}, cost $${cost.toFixed(4)})`);
console.log('readiness', tally('readiness'), 'gender', tally('gender'), 'location', tally('location_type'));
console.log('first 20 readiness', personas.slice(0, 20).reduce((m, p) => ((m[p.readiness] = (m[p.readiness] ?? 0) + 1), m), {}));

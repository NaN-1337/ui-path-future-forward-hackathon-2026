// Fixed persona pool (agent/lab/personas.json, generated once by gen-personas.js). First-N subset is deterministic.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'personas.json');
let pool;
export function loadPersonas(n = 20) {
  pool ??= JSON.parse(fs.readFileSync(FILE, 'utf8')).personas;
  if (n > pool.length) throw new Error(`persona_count ${n} > pool size ${pool.length}`);
  return pool.slice(0, n);
}

const READY = { just_browsing: 'just browsing, not planning to buy today', comparing: 'comparing options, might buy if convinced', ready_to_buy: 'ready to buy if the shop has what you need' };
/** Second-person persona card used as the system prompt. */
export function personaCard(p) {
  return [
    `You are ${p.name}, ${p.age}, ${p.gender}, from ${p.city} (Romania), working as ${p.occupation} (${p.income} income).`,
    `Outdoors: ${p.activity}. Experience: ${p.experience}.`,
    `Shopping: buys gear online ${p.shopping_frequency}; price sensitivity ${p.price_sensitivity}. You decide like this: ${p.research_style}.`,
    `A small online shop earns your trust when: ${p.trusts}.`,
    `Your goals: ${p.goals.join('; ')}.`,
    `What annoys you in online shops: ${p.pain_points.join('; ')}.`,
    `This session: you came from ${p.arrived_from}, looking for ${p.looking_for}. You are ${READY[p.readiness] ?? p.readiness}. Context: ${p.time_pressure}.`,
    `Personality: ${p.personality}`,
  ].join('\n');
}

/**
 * Device for browsing sessions, derived deterministically from the persona's session context (personas.json has no device field):
 * social/messaging arrivals and phone/tablet mentions browse on a phone, everyone else on a laptop. 13 of the first 20 are mobile,
 * close to the ~65% mobile share of Romanian e-commerce traffic.
 */
export function personaDevice(p) {
  const s = `${p.arrived_from} ${p.time_pressure}`.toLowerCase();
  return /instagram|tiktok|facebook|whatsapp|phone|mobile|tablet|telefon/.test(s) ? 'mobile' : 'desktop';
}

// Persona cards. Pools: Poteca's fixed pool agent/lab/personas.json (gen-personas.js); every other shop gets its own pool
// generated from the run's inputs (pools.js, agent/lab/personas/<shop_id>.json). A run's exact shoppers are in
// runs/<id>/lab/personas/pool.json. loadPersonas(n) still returns the first N of the Poteca pool (tests/tools).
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
/**
 * Second-person persona card used as the system prompt. Poteca personas (no country_name) keep the original wording byte for
 * byte, so their cached votes and browse sessions stay valid; per-shop personas carry country_name + shop_context.
 */
export function personaCard(p) {
  const legacy = p.country_name === undefined;
  return [
    `You are ${p.name}, ${p.age}, ${p.gender}, from ${p.city} (${legacy ? 'Romania' : p.country_name}), working as ${p.occupation} (${p.income} income).`,
    legacy ? `Outdoors: ${p.activity}. Experience: ${p.experience}.` : `Your situation as a shopper for ${p.shop_context}: ${p.activity}. Experience with these products: ${p.experience}.`,
    legacy ? `Shopping: buys gear online ${p.shopping_frequency}; price sensitivity ${p.price_sensitivity}. You decide like this: ${p.research_style}.` : `Shopping: buys these products online ${p.shopping_frequency}; price sensitivity ${p.price_sensitivity}. You decide like this: ${p.research_style}.`,
    `A small online shop earns your trust when: ${p.trusts}.`,
    `Your goals: ${p.goals.join('; ')}.`,
    `What annoys you in online shops: ${p.pain_points.join('; ')}.`,
    `This session: you came from ${p.arrived_from}, looking for ${p.looking_for}. You are ${READY[p.readiness] ?? p.readiness}${legacy ? '' : `, on your ${p.device === 'mobile' ? 'phone' : 'computer'}`}. Context: ${p.time_pressure}.`,
    `Personality: ${p.personality}`,
  ].join('\n');
}

/**
 * Device for browsing sessions. Per-shop personas have a `device` field. Poteca personas: derived from the session context
 * (social/messaging arrivals and phone/tablet mentions → phone, else laptop; 13 of the first 20 are mobile).
 */
export function personaDevice(p) {
  if (p.device === 'mobile' || p.device === 'desktop') return p.device;
  const s = `${p.arrived_from} ${p.time_pressure}`.toLowerCase();
  return /instagram|tiktok|facebook|whatsapp|phone|mobile|tablet|telefon/.test(s) ? 'mobile' : 'desktop';
}

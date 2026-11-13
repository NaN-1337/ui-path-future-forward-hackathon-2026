import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const engine=path.dirname(fileURLToPath(import.meta.url));
export const packRoot=process.env.SHOP_PACK?path.resolve(path.dirname(engine),process.env.SHOP_PACK):null;
export const identity=packRoot?JSON.parse(fs.readFileSync(path.join(packRoot,'shop.json'),'utf8')):null;
export const dataRoot=packRoot||path.join(engine,'data');
export const publicRoot=path.join(packRoot||engine,'public');
export const runtimeRoot=path.join(packRoot||engine,packRoot?'runtime':'data');
// All pack media stays on this origin. Both /images/foo and images/foo are accepted.
export function asset(value) {
  if(typeof value!=='string'||/^(?:[a-z]+:|\/\/)/i.test(value))return '';
  return '/static/'+value.replace(/^\/?static\//,'').replace(/^\/+/, '');
}
export function fontCss() {
  if(!packRoot)return '';
  const folder=path.join(publicRoot,'fonts');
  if(!fs.existsSync(folder))return '';
  const norm=s=>s.toLowerCase().replace(/[^a-z0-9]/g,'');
  return ['font_heading','font_body'].map(key=>{
    const name=identity.theme?.[key];if(!name)return '';
    const files=fs.readdirSync(folder).filter(f=>/\.(woff2?|ttf|otf)$/i.test(f)&&norm(f).startsWith(norm(name)));
    return files.map(f=>{
      const weight=f.match(/(?:^|[-_])(100|200|300|400|500|600|700|800|900)(?:[-_.]|$)/)?.[1]||(/bold/i.test(f)?'700':'400');
      return `@font-face{font-family:${JSON.stringify(name)};src:url(${JSON.stringify('/static/fonts/'+encodeURIComponent(f))});font-weight:${(files.length===1||/wght|variable/i.test(f))?'100 900':weight};font-style:${/italic/i.test(f)?'italic':'normal'};font-display:swap}`;
    }).join('');
  }).join('');
}

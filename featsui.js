import * as feats from './feats.js';
import { MEDAL, TIER, CATS, FEATS, RANKS } from './feats.js';

// ============================================================
//  Erfolge on screen: the medal that pops up in flight, the medals of a flight in the result, the list in the menu
// ============================================================

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ---------------- in flight: one medal after the other, each for a moment
const queue = [];
let busy = false, sound = () => {};
export const setSound = fn => { sound = fn; };
function next() {
  const el = $('medal');
  if (!queue.length) { busy = false; return; }
  busy = true;
  const m = queue.shift();
  el.className = 'k' + (m.rank ? 3 : m.k);
  el.innerHTML = m.rank ? `<span class="mi">⬆️</span><div><b>NEUER RANG</b><small>${esc(m.rank)}</small></div>`
    : `<span class="mi">${MEDAL[m.k]}</span><div><b>${esc(m.f.icon + ' ' + m.f.name)} · ${TIER[m.k]}</b><small>${esc(m.text)}</small></div>`;
  void el.offsetWidth; el.classList.add('pop');
  sound(m);
  setTimeout(next, 2600);
}
export function popMedal(m) {
  queue.push(m);
  if (m.rankUp) queue.push({ rank: m.rankUp });
  if (!busy) next();
}

// ---------------- the result: what this flight brought
export function endRows(news) {
  if (!news.length) return '';
  const best = new Map();
  for (const n of news) if (!best.has(n.f.id) || best.get(n.f.id).k < n.k) best.set(n.f.id, n);       // (two tiers at once: the higher)
  const list = [...best.values()].sort((a, b) => b.k - a.k);
  const shown = list.slice(0, 6).map(n => `<span>${MEDAL[n.k]} ${esc(n.f.name)}</span>`).join('') + (list.length > 6 ? `<span>+${list.length - 6} weitere</span>` : '');
  return `<div class="medals"><b>🏅 ${list.length === 1 ? 'Neue Medaille' : list.length + ' neue Medaillen'}</b>${shown}</div>`;
}

// ---------------- the menu: the button, the list
export function chipText() {
  const c = feats.medals(), r = feats.rank();
  return `🏅 Erfolge · ${r.name} · ${c[0] + c[1] + c[2]}/${FEATS.length * 3}`;
}
function rankHtml() {
  const r = feats.rank(), c = feats.medals();
  const pct = r.to ? Math.round((r.p - r.from) / (r.to - r.from) * 100) : 100;
  return `<div class="rk"><span class="rn">Rang ${r.i + 1}/${RANKS.length}: <b>${esc(r.name)}</b></span><span>${r.p.toLocaleString('de-CH')} Punkte</span></div>
    <div class="bar"><div style="width:${pct}%"></div></div>
    <div class="rs"><span>🥇 ${c[2]} &nbsp;🥈 ${c[1]} &nbsp;🥉 ${c[0]}</span><span>${r.next ? `nächster Rang: ${esc(r.next)} bei ${r.to.toLocaleString('de-CH')}` : 'höchster Rang erreicht!'}</span></div>`;
}
function listHtml() {
  let h = '';
  for (const [cat, title] of CATS) {
    const fs = FEATS.filter(f => f.cat === cat);
    const got = fs.reduce((s, f) => s + feats.tier(f.id), 0);
    h += `<div class="fc"><span>${title}</span><span>${got}/${fs.length * 3}</span></div>`;
    for (const f of fs) {
      const k = feats.tier(f.id), v = feats.value(f.id), p = feats.progress(f);
      const ms = [0, 1, 2].map(j => `<i class="${j < k ? 'on' : ''}">${MEDAL[j]}</i>`).join('');
      const goal = k >= 3 ? `✓ ${f.what(f.t[2])}` : `${TIER[k]}: ${f.what(f.t[k])}`;
      const val = v === undefined || v === null || (f.kind !== 'min' && !v) ? '' : `${f.kind === 'sum' || f.kind === 'set' ? 'bisher' : 'Bestwert'}: ${esc(f.fmt(v))}`;
      h += `<div class="feat k${k}"><div class="fi">${f.icon}</div><div class="fb"><div class="fn"><span>${esc(f.name)}</span><span class="fm">${ms}</span></div>
        <div class="fd">${esc(goal)}</div><div class="fp"><div style="width:${Math.round(p * 100)}%"></div></div>${val ? `<div class="fv">${val}</div>` : ''}</div></div>`;
    }
  }
  return h;
}
export function initFeatsUi() {
  const btn = $('featsBtn'), panel = $('feats');
  const refresh = () => { const title = chipText().replace('🏅 ', '');
    $('featText').textContent = 'Erfolge  ' + title.split(' · ').pop();
    btn.title = title; btn.setAttribute('aria-label', title); };
  btn.addEventListener('click', () => { $('featsRank').innerHTML = rankHtml(); $('featsList').innerHTML = listHtml(); $('featsList').scrollTop = 0; panel.classList.remove('hidden'); });
  $('featsClose').addEventListener('click', () => { panel.classList.add('hidden'); refresh(); });
  refresh();
  return refresh;
}

// Sauvegarde COMPLÈTE de RELAYS sur le PC (lecture seule : ne modifie rien dans Supabase).
// Contenu : toutes les tables (JSON) + tous les fichiers (photos, pièces jointes, justificatifs).
// Usage : node scripts/sauvegarde-relays.mjs [dossier]      (défaut : Documents\Sauvegardes-RELAYS)
// Garde les 30 dernières sauvegardes (supprime seulement ses propres dossiers datés plus anciens).
import fs from 'fs'
import path from 'path'
import os from 'os'
import { fileURLToPath } from 'url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const env = Object.fromEntries(fs.readFileSync(path.join(root, '.env.local'), 'utf8').split(/\r?\n/).filter(l => l.includes('=') && !l.startsWith('#')).map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, '')] }))
const BASE = env.NEXT_PUBLIC_SUPABASE_URL, KEY = env.SUPABASE_SERVICE_ROLE_KEY
if (!BASE || !KEY) { console.error('Clés Supabase introuvables dans .env.local'); process.exit(1) }
const H = { apikey: KEY, Authorization: 'Bearer ' + KEY }
const DEST = process.argv[2] || process.env.RELAYS_BACKUP_DIR || path.join(os.homedir(), 'Documents', 'Sauvegardes-RELAYS')
const KEEP = 30

const now = new Date()
const p2 = n => String(n).padStart(2, '0')
const stamp = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}_${p2(now.getHours())}h${p2(now.getMinutes())}`
const out = path.join(DEST, stamp + '_en-cours')
fs.mkdirSync(path.join(out, 'tables'), { recursive: true })
const report = []
const log = s => { console.log(s); report.push(s) }
let errors = 0

async function get(url, opts = {}) {
  for (let i = 0; i < 3; i++) {
    try { const r = await fetch(url, { headers: H, ...opts }); if (r.ok || r.status < 500) return r } catch { /* nouvel essai */ }
    await new Promise(r => setTimeout(r, 1500 * (i + 1)))
  }
  throw new Error('Échec réseau : ' + url)
}

// 1) Liste des tables (description officielle de l'API)
const spec = await (await get(BASE + '/rest/v1/')).json()
const tables = Object.keys(spec.definitions ?? {}).sort()
log(`Sauvegarde RELAYS du ${now.toLocaleString('fr-FR')} — ${tables.length} tables`)

// 2) Toutes les lignes de chaque table, par pages de 1000
for (const t of tables) {
  const rows = []
  try {
    for (let off = 0; ; off += 1000) {
      const r = await get(`${BASE}/rest/v1/${encodeURIComponent(t)}?select=*&limit=1000&offset=${off}`)
      if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 120)}`)
      const page = await r.json()
      rows.push(...page)
      if (page.length < 1000) break
    }
    fs.writeFileSync(path.join(out, 'tables', t + '.json'), JSON.stringify(rows, null, 1))
    log(`  table ${t} : ${rows.length} lignes`)
  } catch (e) { errors++; log(`  ⚠ table ${t} : ${e.message}`) }
}

// 3) Fichiers (buckets de stockage)
async function listAll(bucket, prefix = '') {
  const files = []
  for (let off = 0; ; off += 1000) {
    const r = await get(`${BASE}/storage/v1/object/list/${bucket}`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix, limit: 1000, offset: off, sortBy: { column: 'name', order: 'asc' } }) })
    if (!r.ok) throw new Error('liste HTTP ' + r.status)
    const items = await r.json()
    for (const it of items) {
      if (it.id) files.push(prefix ? `${prefix}/${it.name}` : it.name)
      else files.push(...await listAll(bucket, prefix ? `${prefix}/${it.name}` : it.name))
    }
    if (items.length < 1000) break
  }
  return files
}
try {
  const buckets = await (await get(BASE + '/storage/v1/bucket')).json()
  for (const b of Array.isArray(buckets) ? buckets : []) {
    let n = 0, bytes = 0
    try {
      for (const f of await listAll(b.name)) {
        const r = await get(`${BASE}/storage/v1/object/${b.name}/${f.split('/').map(encodeURIComponent).join('/')}`)
        if (!r.ok) { errors++; log(`  ⚠ fichier ${b.name}/${f} : HTTP ${r.status}`); continue }
        const buf = Buffer.from(await r.arrayBuffer())
        const dest = path.join(out, 'fichiers', b.name, ...f.split('/'))
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        fs.writeFileSync(dest, buf); n++; bytes += buf.length
      }
      log(`  fichiers ${b.name} : ${n} fichiers, ${(bytes / 1048576).toFixed(1)} Mo`)
    } catch (e) { errors++; log(`  ⚠ fichiers ${b.name} : ${e.message}`) }
  }
} catch (e) { errors++; log('  ⚠ stockage : ' + e.message) }

log(errors ? `TERMINÉ AVEC ${errors} PROBLÈME(S) — voir lignes ⚠` : 'TERMINÉ SANS PROBLÈME')
fs.writeFileSync(path.join(out, 'rapport.txt'), report.join('\n'))
const final = path.join(DEST, stamp + (errors ? '_AVEC-PROBLEMES' : ''))
fs.renameSync(out, final)

// 4) Rotation : on garde les 30 plus récentes (seuls nos dossiers datés sont concernés)
const mine = fs.readdirSync(DEST).filter(d => /^\d{4}-\d{2}-\d{2}_\d{2}h\d{2}(_AVEC-PROBLEMES)?$/.test(d)).sort()
for (const d of mine.slice(0, Math.max(0, mine.length - KEEP))) fs.rmSync(path.join(DEST, d), { recursive: true, force: true })
console.log('Dossier : ' + final)
process.exit(errors ? 2 : 0)

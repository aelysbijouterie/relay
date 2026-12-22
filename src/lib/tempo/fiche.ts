// Fiche « Tempo » d'une carte Opération commerciale (colonne tasks.op_tempo) : les champs du formulaire « Nouvelle opération » de Tempo.

export interface TempoFiche {
  type_operation: string
  priorite: 'normale' | 'urgente'
  canal: 'magasin_web' | 'magasin' | 'web'
  date_livraison: string
  cgv_magasin: string
  cgv_web: string
  marques_exclues: string
  echeances: { ebauche: string; declinaisons: string; envoi_impression: string; controle_reception: string }
}

const text = (v: unknown, max = 5000) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const date = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '')

/** Nettoie une fiche reçue du navigateur ou lue en base (valeurs inconnues → valeurs par défaut de Tempo). */
export function sanitizeFiche(raw: unknown): TempoFiche {
  const f = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const e = (f.echeances && typeof f.echeances === 'object' ? f.echeances : {}) as Record<string, unknown>
  return {
    type_operation: text(f.type_operation, 100),
    priorite: f.priorite === 'urgente' ? 'urgente' : 'normale',
    canal: f.canal === 'magasin' || f.canal === 'web' ? f.canal : 'magasin_web',
    date_livraison: date(f.date_livraison),
    cgv_magasin: text(f.cgv_magasin),
    cgv_web: text(f.cgv_web),
    marques_exclues: text(f.marques_exclues, 500),
    echeances: {
      ebauche: date(e.ebauche), declinaisons: date(e.declinaisons),
      envoi_impression: date(e.envoi_impression), controle_reception: date(e.controle_reception),
    },
  }
}

'use client'

import { useCallback, useEffect, useState } from 'react'
import { Loader2, Send, ExternalLink } from 'lucide-react'
import { toast } from 'sonner'
import type { TempoFiche } from '@/lib/tempo/fiche'
import { buildCgvText } from '@/lib/tempo/logic'

interface Data {
  nom: string; date_debut: string; date_fin: string; mecanique: string
  fiche: TempoFiche; types: string[]; blocked: string | null; url: string | null; linked: boolean
}

const input = 'w-full mt-1 px-3 py-2 rounded-lg bg-muted/50 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-muted-foreground'

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <label className={`block text-xs font-semibold text-muted-foreground ${wide ? 'sm:col-span-2' : ''}`}>
      {label}
      {children}
    </label>
  )
}

/** Fiche « Tempo » d'une carte Opération commerciale et bouton « Envoyer vers Tempo ». */
export function TempoPanel({ taskId, onSaved }: { taskId: string; onSaved: (v: { date_debut: string; date_fin: string; mecanique: string; cgv: string }) => void }) {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<'save' | 'send' | null>(null)

  const load = useCallback(async () => {
    const r = await fetch(`/api/tasks/${taskId}/tempo`, { cache: 'no-store' })
    const j = await r.json().catch(() => ({}))
    if (r.ok) { setData(j); setError(null) } else if (r.status !== 403) setError(j.error ?? 'Fiche Tempo indisponible')
  }, [taskId])
  useEffect(() => { load() }, [load])

  async function submit(send: boolean) {
    if (!data) return
    setBusy(send ? 'send' : 'save')
    const r = await fetch(`/api/tasks/${taskId}/tempo`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nom: data.nom, date_debut: data.date_debut, date_fin: data.date_fin, mecanique: data.mecanique, fiche: data.fiche, send }),
    })
    const j = await r.json().catch(() => ({}))
    setBusy(null)
    if (!r.ok) { toast.error(j.error ?? 'Erreur', { duration: 12000 }); return }
    toast.success(j.message)
    onSaved({ date_debut: data.date_debut, date_fin: data.date_fin, mecanique: data.mecanique, cgv: buildCgvText(data.fiche.cgv_magasin, data.fiche.cgv_web) })
    if (send) load()
  }

  if (error) return <p className="text-xs text-red-600">{error}</p>
  if (!data) return null
  if (data.linked) {
    return (
      <p className="text-sm font-semibold text-green-600 flex items-center gap-2 flex-wrap">
        ✓ Dans Tempo
        {data.url && <a href={data.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline text-muted-foreground font-medium">Ouvrir dans Tempo <ExternalLink className="w-3.5 h-3.5" /></a>}
      </p>
    )
  }

  const set = (p: Partial<Data>) => setData(d => d && { ...d, ...p })
  const fiche = (p: Partial<TempoFiche>) => setData(d => d && { ...d, fiche: { ...d.fiche, ...p } })
  const ech = (k: keyof TempoFiche['echeances'], v: string) => fiche({ echeances: { ...data.fiche.echeances, [k]: v } })

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="inline-flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-bold text-white" style={{ backgroundColor: 'var(--accent)' }}>
        <Send className="w-4 h-4" /> Préparer l’envoi vers Tempo
      </button>
    )
  }

  return (
    <div className="border-t border-border pt-3 space-y-3">
      <p className="text-xs font-bold uppercase tracking-wider">Fiche Tempo</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Nom de l’opération" wide><input className={input} value={data.nom} onChange={e => set({ nom: e.target.value })} /></Field>
        <Field label="Type d’opération">
          <select className={input} value={data.fiche.type_operation} onChange={e => fiche({ type_operation: e.target.value })}>
            <option value="">— Choisir —</option>
            {data.types.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
        </Field>
        <Field label="Priorité">
          <select className={input} value={data.fiche.priorite} onChange={e => fiche({ priorite: e.target.value as TempoFiche['priorite'] })}>
            <option value="normale">Normale</option><option value="urgente">Urgente</option>
          </select>
        </Field>
        <Field label="Date de début"><input type="date" className={input} value={data.date_debut} onChange={e => set({ date_debut: e.target.value })} /></Field>
        <Field label="Date de fin"><input type="date" className={input} value={data.date_fin} onChange={e => set({ date_fin: e.target.value })} /></Field>
        <Field label="Canal">
          <select className={input} value={data.fiche.canal} onChange={e => fiche({ canal: e.target.value as TempoFiche['canal'] })}>
            <option value="magasin_web">Magasin + Web</option><option value="magasin">Magasin uniquement</option><option value="web">Web uniquement</option>
          </select>
        </Field>
        <Field label="Livraison souhaitée en magasin"><input type="date" className={input} value={data.fiche.date_livraison} onChange={e => fiche({ date_livraison: e.target.value })} /></Field>
        <Field label="Mécanique" wide><textarea rows={2} className={input} value={data.mecanique} onChange={e => set({ mecanique: e.target.value })} /></Field>
        <Field label="CGV magasin"><textarea rows={3} className={input} value={data.fiche.cgv_magasin} onChange={e => fiche({ cgv_magasin: e.target.value })} /></Field>
        <Field label="CGV web"><textarea rows={3} className={input} value={data.fiche.cgv_web} onChange={e => fiche({ cgv_web: e.target.value })} /></Field>
        <Field label="Marques exclues" wide><input className={input} value={data.fiche.marques_exclues} onChange={e => fiche({ marques_exclues: e.target.value })} placeholder="Ex : Briston, Seiko" /></Field>
        <Field label="Ébauche validée pour le"><input type="date" className={input} value={data.fiche.echeances.ebauche} onChange={e => ech('ebauche', e.target.value)} /></Field>
        <Field label="Déclinaisons prêtes pour le"><input type="date" className={input} value={data.fiche.echeances.declinaisons} onChange={e => ech('declinaisons', e.target.value)} /></Field>
        <Field label="Envoi imprimeur pour le"><input type="date" className={input} value={data.fiche.echeances.envoi_impression} onChange={e => ech('envoi_impression', e.target.value)} /></Field>
        <Field label="Contrôle réception pour le"><input type="date" className={input} value={data.fiche.echeances.controle_reception} onChange={e => ech('controle_reception', e.target.value)} /></Field>
      </div>
      {data.blocked && <p className="text-xs font-semibold text-amber-600">{data.blocked}</p>}
      <p className="text-xs text-muted-foreground">Les formats et les boutiques se choisissent ensuite dans Tempo.</p>
      <div className="flex flex-wrap justify-end gap-2">
        <button onClick={() => setOpen(false)} className="px-3 py-2 rounded-lg text-sm border border-border hover:bg-muted">Fermer</button>
        <button onClick={() => submit(false)} disabled={!!busy} className="px-3 py-2 rounded-lg text-sm border border-border hover:bg-muted disabled:opacity-50 inline-flex items-center gap-1.5">
          {busy === 'save' && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Enregistrer sans envoyer
        </button>
        <button onClick={() => submit(true)} disabled={!!busy || !!data.blocked} className="px-4 py-2 rounded-xl text-sm font-bold text-white disabled:opacity-50 inline-flex items-center gap-2" style={{ backgroundColor: 'var(--accent)' }}>
          {busy === 'send' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Envoyer vers Tempo
        </button>
      </div>
    </div>
  )
}

'use client'

import { useState, useEffect } from 'react'
import { X, Loader2, AlertTriangle, Paperclip } from 'lucide-react'
import { toast } from 'sonner'
import { countWorkdays, boutiqueDayOptions } from '@/lib/absences/workdays'
import { expandWeeklyPeriods, MAX_RECURRING_PERIODS } from '@/lib/absences/recurrence'
import { ABSENCE_TYPES, ABSENCE_COLORS, type AbsenceType, type AbsencePeriod, type Absence } from '@/types/absences'

// Opération commerciale (planning PAC) : sert à prévenir quand on pose des congés dessus.
export interface CommercialOperation {
  id: string
  title: string
  op_date_debut: string | null
  op_date_fin: string | null
  op_mecanique?: string | null
}

export function NewAbsenceModal({ absence, operations = [], allowedTypes, boutique = false, initialType, onClose, onCreated }: { absence?: Absence | null; operations?: CommercialOperation[]; allowedTypes?: AbsenceType[]; boutique?: boolean; initialType?: AbsenceType; onClose: () => void; onCreated: () => void }) {
  const editing = !!absence
  const [type, setType] = useState<AbsenceType>(absence?.type ?? initialType ?? 'Congés payés')
  const [startDate, setStartDate] = useState(absence?.start_date ?? '')
  const [endDate, setEndDate] = useState(absence?.end_date ?? '')
  const [startPeriod, setStartPeriod] = useState<AbsencePeriod>(absence?.start_period ?? 'full')
  const [endPeriod, setEndPeriod] = useState<AbsencePeriod>(absence?.end_period ?? 'full')
  const [reason, setReason] = useState(absence?.reason ?? '')
  const [saving, setSaving] = useState(false)
  // Alternance récurrente : « tous les lundis et mardis, jusqu'au … » (une période par semaine, créées d'un coup).
  const [repeat, setRepeat] = useState(false)
  const [weekdays, setWeekdays] = useState<number[]>([])
  // Absence signalée (boutique) : justificatif facultatif, glissé-déposé ou choisi dans les fichiers.
  const [file, setFile] = useState<File | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [conflicts, setConflicts] = useState<{ name: string; type: string; start_date: string; end_date: string; status: string }[]>([])
  // Règles boutique : blocks = demande impossible, warnings = déconseillé (voir /api/absences/rules).
  const [rules, setRules] = useState<{ blocks: string[]; warnings: string[] }>({ blocks: [], warnings: [] })
  // Solde de congés payés du collaborateur (jours restants, jours déjà en attente de validation).
  const [balance, setBalance] = useState<{ remaining: number | null; pending: number; rttRemaining: number | null; pendingRtt: number } | null>(null)
  useEffect(() => {
    fetch('/api/absences/balance', { cache: 'no-store' }).then(r => r.json())
      .then(d => setBalance(d?.conges ? { remaining: d.conges.remaining ?? null, pending: Number(d.pending ?? 0), rttRemaining: d.rtt?.remaining ?? null, pendingRtt: Number(d.pendingRtt ?? 0) } : null))
      .catch(() => {})
  }, [])

  // Détection de chevauchement dans le même service quand les dates changent.
  useEffect(() => {
    if (!startDate || !endDate) { setConflicts([]); setRules({ blocks: [], warnings: [] }); return }
    const ctrl = new AbortController()
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/absences/overlap?from=${startDate}&to=${endDate}`, { signal: ctrl.signal })
        const d = await r.json()
        setConflicts(Array.isArray(d.conflicts) ? d.conflicts : [])
      } catch { /* noop */ }
      try {
        const r = await fetch(`/api/absences/rules?from=${startDate}&to=${endDate}&sp=${startPeriod}&ep=${startDate === endDate ? startPeriod : endPeriod}${absence ? `&exclude=${absence.id}` : ''}`, { signal: ctrl.signal })
        const d = await r.json()
        setRules({ blocks: Array.isArray(d.blocks) ? d.blocks : [], warnings: Array.isArray(d.warnings) ? d.warnings : [] })
      } catch { /* noop */ }
    }, 300)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [startDate, endDate, startPeriod, endPeriod, absence])

  // Boutique : « Maladie » et « Autre » sont des absences signalées (pas de validation, pas de solde).
  const isReport = !editing && boutique && (type === 'Maladie' || type === 'Autre')
  const recurring = repeat && type === 'Alternance' && !editing
  const recurringPeriods = recurring && startDate && endDate ? expandWeeklyPeriods(startDate, endDate, weekdays) : []
  const sameDay = !recurring && startDate && endDate && startDate === endDate
  // Décompte des jours ouvrés demandés (fériés et week-ends exclus) et solde après la demande.
  // Boutiques : le samedi compte pour les congés payés (magasins ouverts).
  const effectiveType = editing ? absence?.type : type
  const dayOpts = boutique ? boutiqueDayOptions(effectiveType ?? '') : {}
  const requestedDays = startDate && endDate && endDate >= startDate
    ? countWorkdays(startDate, endDate, startPeriod, startDate === endDate ? startPeriod : endPeriod, dayOpts) : 0
  const isConges = effectiveType === 'Congés payés' || effectiveType === 'RTT'
  const isRtt = effectiveType === 'RTT'
  // En modification d'un congé déjà validé, ses jours sont déjà déduits du solde : on les rend d'abord.
  const alreadyCounted = editing && absence && absence.type === effectiveType && absence.status === 'Validé'
    ? countWorkdays(absence.start_date, absence.end_date, absence.start_period, absence.end_period, dayOpts) : 0
  const baseRemaining = balance ? (isRtt ? balance.rttRemaining : balance.remaining) : null
  const basePending = balance ? (isRtt ? balance.pendingRtt : balance.pending) : 0
  const remainingAfter = baseRemaining != null ? baseRemaining + alreadyCounted - basePending - requestedDays : null
  // Les règles ne s'appliquent qu'aux congés payés d'une boutique (l'alternance reste libre).
  const blocked = ((editing ? absence?.type : type) === 'Congés payés' || (editing ? absence?.type : type) === 'RTT') && rules.blocks.length > 0

  // Opérations commerciales qui chevauchent la période demandée.
  const opConflicts = (startDate && endDate && (type === 'Congés payés' || type === 'RTT'))
    ? operations.filter(o => {
        const end = o.op_date_fin ? o.op_date_fin.slice(0, 10) : (o.op_date_debut ? o.op_date_debut.slice(0, 10) : null)
        const start = o.op_date_debut ? o.op_date_debut.slice(0, 10) : end
        return !!start && !!end && start <= endDate && end >= startDate
      })
    : []

  async function submit() {
    if (!startDate || !endDate) { toast.error('Indiquez les dates'); return }
    if (new Date(endDate) < new Date(startDate)) { toast.error('La date de fin doit être après le début'); return }
    if (recurring && weekdays.length === 0) { toast.error('Choisissez au moins un jour de la semaine'); return }
    if (recurring && recurringPeriods.length === 0) { toast.error('Aucun des jours choisis ne tombe dans cette période'); return }
    if (recurring && recurringPeriods.length > MAX_RECURRING_PERIODS) { toast.error('Trop de périodes : rapprochez la date de fin'); return }
    setSaving(true)
    try {
      if (editing) {
        // Modification des dates d'une absence validée → demande de modif.
        const r = await fetch(`/api/absences/${absence!.id}`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ start_date: startDate, end_date: endDate, start_period: startPeriod, end_period: sameDay ? startPeriod : endPeriod }),
        })
        if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error ?? 'Envoi impossible') }
        const res = await r.json()
        if (!res.autoValidated) {
          !boutique && fetch('/api/notify/absence-request', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type, start_date: startDate, end_date: endDate, modification: true }),
          }).catch(() => {})
          toast.success('Demande de modification envoyée')
        } else {
          toast.success('Dates modifiées')
        }
      } else {
        const r = await fetch('/api/absences', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type, start_date: startDate, end_date: endDate, start_period: recurring ? 'full' : startPeriod, end_period: recurring ? 'full' : (sameDay ? startPeriod : endPeriod), reason, has_file: isReport && !!file, ...(recurring ? { recurrence: { weekdays } } : {}) }),
        })
        if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error ?? 'Envoi impossible') }
        const res = await r.json()
        if (!res.autoValidated) {
          !boutique && fetch('/api/notify/absence-request', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type, start_date: startDate, end_date: endDate }),
          }).catch(() => {})
          toast.success('Demande envoyée')
        } else {
          // Alternance saisie librement ou absence signalée : pas de validation, mais la RH est informée.
          if (type === 'Alternance' || isReport) {
            !boutique && fetch('/api/notify/absence-request', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ type, start_date: startDate, end_date: endDate, info: true }),
            }).catch(() => {})
          }
          // Justificatif (arrêt maladie) : envoyé juste après l'enregistrement de l'absence.
          let attachFailed = false
          if (isReport && file && res.id) {
            const fd = new FormData(); fd.append('file', file)
            const up = await fetch(`/api/absences/${res.id}/attachment`, { method: 'POST', body: fd }).catch(() => null)
            if (!up || !up.ok) {
              attachFailed = true; const e = await up?.json().catch(() => ({})); toast.error(e?.error ?? 'Le justificatif n\'a pas pu être envoyé')
              fetch(`/api/absences/${res.id}/notify`, { method: 'POST' }).catch(() => {}) // la RH est prévenue quand même, sans justificatif
            }
          }
          toast.success(type === 'Alternance' ? (res.count > 1 ? `${res.count} périodes enregistrées${res.skipped ? ` (${res.skipped} déjà existante${res.skipped > 1 ? 's' : ''})` : ''}` : 'Période enregistrée') : isReport ? (attachFailed ? 'Absence signalée (sans justificatif)' : 'Absence signalée au pôle RH') : 'Absence enregistrée (validée)')
        }
      }
      onCreated()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Envoi impossible'); setSaving(false) }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4" onClick={onClose}>
      {/* La fenêtre ne dépasse jamais l'écran : elle défile, et le bouton d'envoi reste visible en bas. */}
      <div className="bg-card rounded-2xl w-full max-w-md p-6 max-h-[calc(100vh-2rem)] supports-[height:100dvh]:max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain" onClick={e => e.stopPropagation()}
        style={{ boxShadow: '0 30px 80px rgba(20,30,40,0.2)' }}>
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-extrabold tracking-tight">{editing ? 'Modifier les dates' : 'Poser une demande'}</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-muted transition-colors"><X className="w-5 h-5" /></button>
        </div>

        <div className="space-y-4">
          {!editing && (
            <div>
              <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Type d'absence</label>
              <div className="grid grid-cols-2 gap-2 mt-2">
                {(allowedTypes ?? ABSENCE_TYPES).map(t => (
                  <button key={t} onClick={() => setType(t)}
                    className={`px-3 py-2 rounded-lg text-sm font-medium border transition-all text-left ${type === t ? 'text-white border-transparent' : 'border-border hover:bg-muted'}`}
                    style={type === t ? { backgroundColor: ABSENCE_COLORS[t] } : {}}>{t}</button>
                ))}
              </div>
              {type === 'Alternance' && <p className="text-xs text-muted-foreground mt-2">Les périodes d'alternance sont enregistrées directement, sans validation.</p>}
              {allowedTypes && type === 'Congés payés' && <p className="text-xs text-muted-foreground mt-2">Cette demande sera envoyée au pôle RH pour validation.</p>}
              {isReport && <p className="text-xs text-muted-foreground mt-2">Cette absence est signalée au pôle RH : elle est enregistrée directement, sans validation et sans décompte de congés.</p>}
            </div>
          )}

          {type === 'Alternance' && !editing && (
            <div className="rounded-lg border border-border p-3">
              <label className="flex items-center gap-2 text-sm font-semibold cursor-pointer">
                <input type="checkbox" checked={repeat} onChange={e => setRepeat(e.target.checked)} className="w-4 h-4" />
                Répéter chaque semaine (planning récurrent)
              </label>
              {repeat && (
                <div className="mt-3">
                  <div className="flex flex-wrap gap-1.5">
                    {([[1, 'Lun'], [2, 'Mar'], [3, 'Mer'], [4, 'Jeu'], [5, 'Ven'], [6, 'Sam']] as [number, string][]).map(([d, l]) => (
                      <button key={d} type="button" onClick={() => setWeekdays(w => w.includes(d) ? w.filter(x => x !== d) : [...w, d])}
                        className={`px-3 py-1.5 rounded-lg text-sm font-medium border transition-all ${weekdays.includes(d) ? 'text-white border-transparent' : 'border-border hover:bg-muted'}`}
                        style={weekdays.includes(d) ? { backgroundColor: ABSENCE_COLORS['Alternance'] } : {}}>{l}</button>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground mt-2">
                    {weekdays.length === 0 ? 'Choisissez les jours de la semaine concernés, puis la date butoire ci-dessous.'
                      : startDate && endDate
                        ? (recurringPeriods.length === 0 ? 'Aucun des jours choisis ne tombe dans cette période.'
                          : recurringPeriods.length > MAX_RECURRING_PERIODS ? `Trop de périodes (${recurringPeriods.length}) : rapprochez la date de fin.`
                          : `${recurringPeriods.length} période${recurringPeriods.length > 1 ? 's' : ''} seront créées, du ${recurringPeriods[0].start.split('-').reverse().join('/')} au ${recurringPeriods[recurringPeriods.length - 1].end.split('-').reverse().join('/')}. Les jours fériés ne sont pas retirés.`)
                        : 'Indiquez la date de début et la date butoire.'}
                  </p>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{recurring ? 'À partir du' : 'Du'}</label>
              <input type="date" value={startDate} onChange={e => { setStartDate(e.target.value); if (!endDate) setEndDate(e.target.value) }}
                className="w-full mt-1 px-3 py-2 rounded-lg bg-muted/50 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-muted-foreground" />
            </div>
            <div>
              <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{recurring ? 'Jusqu’au (date butoire)' : 'Au'}</label>
              <input type="date" value={endDate} min={startDate} onChange={e => setEndDate(e.target.value)}
                className="w-full mt-1 px-3 py-2 rounded-lg bg-muted/50 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-muted-foreground" />
            </div>
          </div>

          {!recurring && <div className={sameDay ? '' : 'grid grid-cols-2 gap-3'}>
            <div>
              <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{sameDay ? 'Période' : 'Premier jour'}</label>
              <select value={startPeriod} onChange={e => setStartPeriod(e.target.value as AbsencePeriod)}
                className="w-full mt-1 px-3 py-2 rounded-lg bg-muted/50 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-muted-foreground">
                <option value="full">Journée entière</option><option value="am">Matin</option><option value="pm">Après-midi</option>
              </select>
            </div>
            {!sameDay && (
              <div>
                <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Dernier jour</label>
                <select value={endPeriod} onChange={e => setEndPeriod(e.target.value as AbsencePeriod)}
                  className="w-full mt-1 px-3 py-2 rounded-lg bg-muted/50 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-muted-foreground">
                  <option value="full">Journée entière</option><option value="am">Matin</option><option value="pm">Après-midi</option>
                </select>
              </div>
            )}
          </div>}

          {!editing && (
            <div>
              <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Motif (optionnel)</label>
              <textarea value={reason} onChange={e => setReason(e.target.value)} rows={2}
                className="w-full mt-1 px-3 py-2 rounded-lg bg-muted/50 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-muted-foreground resize-none"
                placeholder="Une précision si besoin…" />
            </div>
          )}

          {isReport && (
            <div>
              <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                {type === 'Maladie' ? 'Arrêt maladie' : 'Justificatif'} (optionnel)
              </label>
              <label
                onDragOver={e => { e.preventDefault(); setDragOver(true) }}
                onDragLeave={() => setDragOver(false)}
                onDrop={e => {
                  e.preventDefault(); setDragOver(false)
                  const f = e.dataTransfer.files?.[0]
                  if (f) setFile(f)
                }}
                className={`mt-1 flex flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 py-5 text-center cursor-pointer transition-colors ${dragOver ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/40'}`}>
                <Paperclip className="w-5 h-5 text-muted-foreground" />
                {file ? (
                  <>
                    <span className="text-sm font-semibold break-all">{file.name}</span>
                    <span className="text-xs text-muted-foreground">{(file.size / 1024 / 1024).toFixed(1).replace('.', ',')} Mo · cliquez pour changer</span>
                  </>
                ) : (
                  <>
                    <span className="text-sm font-medium">Glissez le justificatif ici</span>
                    <span className="text-xs text-muted-foreground">ou cliquez pour le choisir · PDF, JPG ou PNG · 10 Mo maximum</span>
                  </>
                )}
                <input type="file" className="hidden" accept="application/pdf,image/*"
                  onChange={e => { const f = e.target.files?.[0]; if (f) setFile(f) }} />
              </label>
              {file && (
                <button type="button" onClick={() => setFile(null)} className="text-xs text-muted-foreground hover:text-foreground mt-1 underline">Retirer le fichier</button>
              )}
            </div>
          )}

          {isConges && requestedDays > 0 && (
            <div className="rounded-lg p-3 border border-border bg-muted/30">
              <p className="text-sm">
                <span className="font-bold">{String(requestedDays).replace('.', ',')} jour{requestedDays > 1 ? 's' : ''} ouvré{requestedDays > 1 ? 's' : ''}</span> demandé{requestedDays > 1 ? 's' : ''}
              </p>
              {remainingAfter != null && balance && !blocked && (
                <>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {isRtt ? 'RTT restants' : 'Reste à poser'} : {String(Math.round((baseRemaining! + alreadyCounted) * 100) / 100).replace('.', ',')} j
                    {basePending > 0 && <> · dont {String(basePending).replace('.', ',')} j déjà en attente de validation</>}
                  </p>
                  <p className="text-sm font-bold mt-1" style={{ color: remainingAfter < 0 ? '#DC2626' : '#1F9D57' }}>
                    Il vous restera {String(Math.round(remainingAfter * 100) / 100).replace('.', ',')} j
                  </p>
                  {remainingAfter < 0 && (
                    <p className="text-xs font-semibold mt-0.5" style={{ color: '#DC2626' }}>
                      Solde négatif : ces jours sont pris par anticipation (possible, mais à valider par la RH).
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {blocked && (
            <div className="rounded-lg p-3 border" style={{ backgroundColor: 'rgba(239,68,68,0.08)', borderColor: 'rgba(239,68,68,0.4)' }}>
              <div className="flex items-center gap-2 mb-1.5">
                <AlertTriangle className="w-4 h-4 flex-shrink-0" style={{ color: '#DC2626' }} />
                <p className="text-sm font-semibold" style={{ color: '#B91C1C' }}>Demande impossible sur ces dates</p>
              </div>
              <ul className="text-xs space-y-0.5 ml-6" style={{ color: '#B91C1C' }}>
                {rules.blocks.map(b => <li key={b}>• {b}</li>)}
              </ul>
              <p className="text-xs mt-2 ml-6 text-muted-foreground">Choisissez d&apos;autres dates, ou contactez le pôle RH.</p>
            </div>
          )}
          {rules.warnings.length > 0 && !blocked && (
            <div className="rounded-lg p-3 border" style={{ backgroundColor: 'rgba(245,158,11,0.08)', borderColor: 'rgba(245,158,11,0.3)' }}>
              <div className="flex items-center gap-2 mb-1.5">
                <AlertTriangle className="w-4 h-4 flex-shrink-0" style={{ color: '#D97706' }} />
                <p className="text-sm font-semibold" style={{ color: '#B45309' }}>Période déconseillée</p>
              </div>
              <ul className="text-xs text-muted-foreground space-y-0.5 ml-6">
                {rules.warnings.map(w => <li key={w}>• {w}</li>)}
              </ul>
            </div>
          )}

          {opConflicts.length > 0 && (
            <div className="rounded-lg p-3 border" style={{ backgroundColor: 'rgba(224,89,106,0.08)', borderColor: 'rgba(224,89,106,0.35)' }}>
              <div className="flex items-center gap-2 mb-1.5">
                <AlertTriangle className="w-4 h-4 flex-shrink-0" style={{ color: '#E0596A' }} />
                <p className="text-sm font-semibold" style={{ color: '#BE3F50' }}>
                  {opConflicts.length > 1 ? 'Opérations commerciales' : 'Opération commerciale'} sur ces dates
                </p>
              </div>
              <ul className="text-xs text-muted-foreground space-y-0.5 ml-6">
                {opConflicts.slice(0, 4).map(o => (
                  <li key={o.id}>★ {o.title}{o.op_mecanique ? ` — ${o.op_mecanique}` : ''}</li>
                ))}
              </ul>
              <p className="text-xs mt-2 ml-6" style={{ color: '#BE3F50' }}>Les congés sont déconseillés pendant une opération. Vous pouvez quand même poser votre demande, le pôle RH décidera.</p>
            </div>
          )}

          {conflicts.length > 0 && (
            <div className="rounded-lg p-3 border" style={{ backgroundColor: 'rgba(245,158,11,0.08)', borderColor: 'rgba(245,158,11,0.3)' }}>
              <div className="flex items-center gap-2 mb-1.5">
                <AlertTriangle className="w-4 h-4 flex-shrink-0" style={{ color: '#D97706' }} />
                <p className="text-sm font-semibold" style={{ color: '#B45309' }}>
                  {conflicts.length} {conflicts.length > 1 ? 'personnes absentes' : 'personne absente'} dans votre service
                </p>
              </div>
              <ul className="text-xs text-muted-foreground space-y-0.5 ml-6">
                {conflicts.slice(0, 4).map((c, i) => (
                  <li key={i}>{c.name} · {c.type}{c.status.includes('attente') ? ' (en attente)' : ''}</li>
                ))}
                {conflicts.length > 4 && <li>+{conflicts.length - 4} autre(s)</li>}
              </ul>
              <p className="text-xs mt-2 ml-6" style={{ color: '#B45309' }}>Vous pouvez quand même poser votre demande.</p>
            </div>
          )}

          <div className="sticky -bottom-6 z-10 -mx-6 -mb-6 px-6 pt-3 pb-4 bg-card border-t border-border">
          <button onClick={submit} disabled={saving || blocked}
            className="w-full py-2.5 rounded-xl text-white text-sm font-bold disabled:opacity-50 transition-transform hover:scale-[1.01]"
            style={{ backgroundColor: 'var(--accent)' }}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin mx-auto" /> : editing ? 'Envoyer la modification' : isReport ? 'Signaler l\'absence' : recurring ? 'Enregistrer le planning' : type === 'Alternance' ? 'Enregistrer la période' : 'Envoyer la demande'}
          </button>
          </div>
        </div>
      </div>
    </div>
  )
}

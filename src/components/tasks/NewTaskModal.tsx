'use client'

import { AIImproveButton } from './AIImproveButton'
import { useState, useEffect, useRef } from 'react'
import { X, Plus, Search, ChevronDown, ChevronUp, CheckSquare, Paperclip, Trash2, FileText, Repeat } from 'lucide-react'
import { toast } from 'sonner'
import { localDateString, getInitials } from '@/lib/utils'
import { createTask } from '@/lib/actions/tasks'
import { TASK_STATUSES, TASK_PRIORITIES } from '@/types'
import type { Department, Profile } from '@/types'
import type { OpCategory } from '@/types/pacMediaKit'
import { OP_CATEGORY_LABELS, canUsePacMediaKit } from '@/types/pacMediaKit'

interface ProfileWithDept extends Profile {
  department?: Department
}

// Élément de checklist en attente (avant création de la carte)
interface DraftChecklistItem {
  id: string        // id temporaire local
  title: string
  group: string
}

interface NewTaskModalProps {
  open:                 boolean
  onClose:              () => void
  onCreated:            () => void
  currentDepartmentId:  string
  departments:          Department[]
  profile:              Profile
}

export function NewTaskModal({ open, onClose, onCreated, currentDepartmentId, departments, profile }: NewTaskModalProps) {
  const [allProfiles, setAllProfiles] = useState<ProfileWithDept[]>([])
  const [loading, setLoading]         = useState(false)
  const [search, setSearch]           = useState('')

  // Champs du formulaire
  const [title, setTitle]             = useState('')
  const [description, setDescription] = useState('')
  const [status, setStatus]           = useState('A Faire')
  const [priority, setPriority]       = useState('Moyenne')
  const [deadline, setDeadline]       = useState('')
  const [deptId, setDeptId]           = useState(currentDepartmentId)
  // PAC & Média Kit (Marketing & Web uniquement) — tous optionnels.
  const [opCategory, setOpCategory]   = useState<OpCategory | ''>('')
  const [opDateDebut, setOpDateDebut] = useState('')
  const [opDateFin, setOpDateFin]     = useState('')
  const [opMecanique, setOpMecanique] = useState('')
  const [opCgv, setOpCgv]             = useState('')
  const [opExclusions, setOpExclusions] = useState('')
  const [opCommentaires, setOpCommentaires] = useState('')
  const [opMontant, setOpMontant]     = useState('')
  const [opReferences, setOpReferences] = useState('')
  const selectedDept = departments.find(d => d.id === deptId)
  const showPacMediaKit = canUsePacMediaKit(selectedDept?.slug)
  // Par défaut, la carte est assignée au créateur (c'est sa todo, tant qu'il
  // ne se retire pas volontairement pour la déléguer entièrement à d'autres).
  const [assigneeIds, setAssigneeIds] = useState<string[]>(profile?.id ? [profile.id] : [])
  const [fournisseur, setFournisseur] = useState('')
  const [refCollection, setRefCollection] = useState('')
  const [showAssignees, setShowAssignees] = useState(false)

  // Récurrence (optionnelle)
  const [isRecurring, setIsRecurring]   = useState(false)
  const [recFrequency, setRecFrequency] = useState('weekly')
  const [recWeekday, setRecWeekday]     = useState(0)
  const [recMonthDay, setRecMonthDay]   = useState(1)
  const [recLeadDays, setRecLeadDays]   = useState(3)
  const [recHorizon, setRecHorizon]     = useState('')  // '' = indéfini

  // Listes à cocher (groupées) à créer en même temps que la carte
  const [checklist, setChecklist]     = useState<DraftChecklistItem[]>([])
  const [newItemTitle, setNewItemTitle] = useState('')
  const [newItemGroup, setNewItemGroup] = useState('Général')

  // Fichiers à joindre dès la création
  const [files, setFiles]             = useState<File[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Modèles de cartes
  interface Template {
    id: string; name: string
    default_title: string | null; default_description: string | null
    default_priority: string | null; default_deadline_days: number | null
    default_subtasks: { title: string; group?: string }[] | null
    department_id: string | null
  }
  const [templates, setTemplates]     = useState<Template[]>([])
  const [savingTemplate, setSavingTemplate] = useState(false)

  useEffect(() => {
    if (!open) return
    fetch('/api/profiles').then(r => r.json()).then(setAllProfiles).catch(() => {})
    // Boutique : la carte est assignée par défaut au collaborateur choisi (jamais au compte du magasin).
    fetch('/api/boutique/members', { cache: 'no-store' }).then(r => r.json())
      .then(d => { if (d?.isBoutique) setAssigneeIds(d.current ? [d.current] : []) }).catch(() => {})
    fetch('/api/templates').then(r => r.json()).then(d => setTemplates(Array.isArray(d) ? d : [])).catch(() => {})
  }, [open])

  useEffect(() => {
    if (!open) {
      setTitle(''); setDescription(''); setStatus('A Faire'); setPriority('Moyenne')
      setDeadline(''); setDeptId(currentDepartmentId); setAssigneeIds([])
      setFournisseur(''); setRefCollection(''); setSearch(''); setShowAssignees(false)
      setChecklist([]); setNewItemTitle(''); setNewItemGroup('Général'); setFiles([])
      setOpCategory(''); setOpDateDebut(''); setOpDateFin(''); setOpMecanique(''); setOpCgv(''); setOpExclusions(''); setOpCommentaires(''); setOpMontant(''); setOpReferences('')
    }
  }, [open, currentDepartmentId])

  const filteredProfiles = allProfiles.filter(p =>
    p.name.toLowerCase().includes(search.toLowerCase()) ||
    p.department?.name?.toLowerCase().includes(search.toLowerCase())
  )

  const byDept = filteredProfiles.reduce<Record<string, ProfileWithDept[]>>((acc, p) => {
    const key = p.department?.name ?? 'Sans département'
    if (!acc[key]) acc[key] = []
    acc[key].push(p)
    return acc
  }, {})

  function toggleAssignee(id: string) {
    setAssigneeIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!title.trim()) { toast.error('Le titre est requis'); return }

    setLoading(true)

    // Cas récurrent : on n'enregistre QUE le modèle (pas de carte immédiate).
    // Les cartes réelles seront créées automatiquement avant chaque échéance.
    if (isRecurring) {
      try {
        const res = await fetch('/api/recurring', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: title.trim(), description: description.trim() || null, priority,
            department_id: deptId || null, frequency: recFrequency,
            weekday: recFrequency === 'weekly' ? recWeekday : null,
            month_day: recFrequency === 'monthly_day' ? recMonthDay : null,
            assignee_ids: assigneeIds,
            lead_days: recLeadDays,
            horizon_months: recHorizon === '' ? null : Number(recHorizon),
          }),
        })
        if (!res.ok) throw new Error()
        toast.success('Carte récurrente programmée')
        setLoading(false)
        onClose()
        onCreated?.()
      } catch {
        setLoading(false)
        toast.error('Erreur lors de la programmation')
      }
      return
    }

    const result = await createTask({
      title:             title.trim(),
      description:       description.trim() || undefined,
      status,
      priority,
      department_id:     deptId,
      deadline:          deadline || null,
      is_cross_team:     false,
      assignees:         assigneeIds,
      extra_departments: [],
      fournisseur_client: fournisseur.trim() || null,
      ref_collection:    refCollection.trim() || null,
      op_category:        opCategory || null,
      op_date_debut:      opDateDebut || null,
      op_date_fin:        opDateFin || null,
      op_mecanique:        opCategory === 'operation_commerciale' ? (opMecanique.trim() || null) : null,
      op_cgv:              opCategory === 'operation_commerciale' ? (opCgv.trim() || null) : null,
      op_exclusions:       opCategory === 'operation_commerciale' ? (opExclusions.trim() || null) : null,
      op_commentaires:     opCategory === 'operation_commerciale' ? (opCommentaires.trim() || null) : null,
      op_montant:          opCategory === 'media_kit' && opMontant ? Number(opMontant) : null,
      op_references:       opCategory === 'media_kit' ? (opReferences.trim() || null) : null,
    })

    if (!result.success) {
      setLoading(false)
      toast.error(result.error ?? 'Erreur lors de la création')
      return
    }

    const newTaskId = result.taskId
    // Enregistrer les sous-tâches (listes à cocher) et les fichiers, si présents.
    if (newTaskId) {
      try {
        for (const item of checklist) {
          await fetch(`/api/tasks/${newTaskId}/subtasks`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: item.title, group_name: item.group }),
          })
        }
        for (const file of files) {
          const fd = new FormData()
          fd.append('file', file)
          await fetch(`/api/tasks/${newTaskId}/attachments`, { method: 'POST', body: fd })
        }
      } catch {
        // La carte est créée ; si un élément annexe échoue, on prévient sans bloquer.
        toast.error('Carte créée, mais un élément (liste/fichier) n\'a pas pu être ajouté')
      }

      // Opération commerciale : rapprochement immédiat avec une opération Tempo de même nom (l'envoi se fait par le bouton de la carte).
      if (opCategory === 'operation_commerciale' || checklist.some(i => /^réalisation des visuels$/i.test(i.title.trim()))) {
        fetch('/api/tempo/sync', { method: 'POST' }).catch(() => {})
      }

      // Notifier les personnes assignées (la route exclut l'auteur et
      // respecte les préférences de chacun).
      const assignedProfiles = allProfiles.filter(p => assigneeIds.includes(p.id))
      if (assignedProfiles.length) {
        fetch('/api/notify/assign', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            assignees: assignedProfiles.map(p => ({ name: p.name, email: p.email })),
            task: { id: newTaskId, title: title.trim(), priority, deadline: deadline || null, is_cross_team: false },
            department: { name: departments.find(d => d.id === deptId)?.name ?? '', color: departments.find(d => d.id === deptId)?.color ?? '#94A3B8' },
            createdByName: profile.name?.split(' ')[0] ?? 'Un collègue',
          }),
        }).catch(() => {})
      }
    }

    setLoading(false)
    toast.success('Tâche créée !')
    onCreated()
    onClose()
  }

  function addChecklistItem() {
    const t = newItemTitle.trim()
    if (!t) return
    setChecklist(prev => [...prev, { id: crypto.randomUUID(), title: t, group: newItemGroup.trim() || 'Général' }])
    setNewItemTitle('')
  }

  function removeChecklistItem(id: string) {
    setChecklist(prev => prev.filter(i => i.id !== id))
  }

  function onPickFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? [])
    setFiles(prev => [...prev, ...picked])
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  function removeFile(idx: number) {
    setFiles(prev => prev.filter((_, i) => i !== idx))
  }

  function applyTemplate(templateId: string) {
    if (!templateId) return
    const tpl = templates.find(t => t.id === templateId)
    if (!tpl) return
    if (tpl.default_title) setTitle(tpl.default_title)
    if (tpl.default_description) setDescription(tpl.default_description)
    if (tpl.default_priority) setPriority(tpl.default_priority)
    if (tpl.department_id) setDeptId(tpl.department_id)
    if (typeof tpl.default_deadline_days === 'number') {
      const d = new Date(); d.setDate(d.getDate() + tpl.default_deadline_days)
      setDeadline(localDateString(d))
    }
    if (Array.isArray(tpl.default_subtasks) && tpl.default_subtasks.length) {
      setChecklist(tpl.default_subtasks.map(s => ({
        id: crypto.randomUUID(), title: s.title, group: s.group ?? 'Général',
      })))
    }
    toast.success(`Modèle « ${tpl.name} » appliqué`)
  }

  async function deleteTemplate(templateId: string) {
    if (!confirm('Supprimer ce modèle ? Cette action est définitive et concerne tout le monde.')) return
    try {
      const res = await fetch(`/api/templates/${templateId}`, { method: 'DELETE' })
      if (!res.ok) throw new Error()
      setTemplates(prev => prev.filter(t => t.id !== templateId))
      toast.success('Modèle supprimé')
    } catch { toast.error('Suppression impossible') }
  }

  async function saveAsTemplate() {
    const name = window.prompt('Nom du modèle :', title.trim() || 'Nouveau modèle')
    if (!name?.trim()) return
    setSavingTemplate(true)
    try {
      const res = await fetch('/api/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          default_title: title.trim() || null,
          default_description: description.trim() || null,
          default_priority: priority,
          department_id: deptId,
          default_subtasks: checklist.map(c => ({ title: c.title, group: c.group })),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      setTemplates(prev => [...prev, { ...data, default_title: title, default_description: description, default_priority: priority, default_deadline_days: null, default_subtasks: checklist.map(c => ({ title: c.title, group: c.group })), department_id: deptId }])
      toast.success('Modèle enregistré')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erreur')
    } finally {
      setSavingTemplate(false)
    }
  }

  if (!open) return null

  const selectedProfiles = allProfiles.filter(p => assigneeIds.includes(p.id))

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="bg-card border border-border rounded-2xl shadow-2xl w-full max-w-lg max-h-[92vh] flex flex-col">

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border shrink-0">
          <h2 className="font-heading font-bold text-lg">Nouvelle tâche</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-muted transition-colors">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-4">

          {/* Appliquer un modèle */}
          {templates.length > 0 && (
            <div className="rounded-xl border border-dashed border-border p-2.5">
              <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5 mb-1.5">
                <FileText className="w-3.5 h-3.5" /> Partir d&apos;un modèle
              </label>
              <div className="flex flex-wrap gap-1.5">
                {templates.map(t => (
                  <span key={t.id} className="group inline-flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-lg border border-border bg-background text-xs hover:border-foreground/30 transition-colors">
                    <button type="button" onClick={() => applyTemplate(t.id)} className="hover:underline">{t.name}</button>
                    <button type="button" onClick={() => deleteTemplate(t.id)}
                      className="p-0.5 rounded hover:bg-red-500/10 text-muted-foreground hover:text-red-500 transition-colors opacity-0 group-hover:opacity-100"
                      title="Supprimer ce modèle">
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Titre */}
          <div>
            <label className="text-sm font-medium block mb-1.5">Titre <span className="text-destructive">*</span></label>
            <input value={title} onChange={e => setTitle(e.target.value)} required autoFocus
              placeholder="Titre de la tâche"
              className="w-full border border-border rounded-xl px-3 py-2.5 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
          </div>

          {/* Description */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="text-sm font-medium">Description</label>
              <AIImproveButton title={title} description={description} onApply={v => { setTitle(v.title); setDescription(v.description) }} />
            </div>
            <textarea value={description} onChange={e => setDescription(e.target.value)} rows={3}
              placeholder="Détails, contexte, instructions…"
              className="w-full border border-border rounded-xl px-3 py-2.5 text-sm bg-background resize-none focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
          </div>

          {/* PAC & Média Kit — uniquement Marketing & Web, entièrement optionnel */}
          {showPacMediaKit && (
            <div className="rounded-xl border border-dashed border-border p-3 space-y-3">
              <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                Catégorie PAC & Média Kit (optionnel)
              </label>
              <select value={opCategory} onChange={e => setOpCategory(e.target.value as OpCategory | '')}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary/30">
                <option value="">— Aucune (carte normale) —</option>
                {(Object.keys(OP_CATEGORY_LABELS) as OpCategory[]).map(c => <option key={c} value={c}>{OP_CATEGORY_LABELS[c]}</option>)}
              </select>

              {opCategory && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-medium block mb-1">Date de début</label>
                      <input type="date" value={opDateDebut} onChange={e => setOpDateDebut(e.target.value)}
                        className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary/30" />
                    </div>
                    <div>
                      <label className="text-xs font-medium block mb-1">Date de fin</label>
                      <input type="date" value={opDateFin} onChange={e => setOpDateFin(e.target.value)}
                        className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary/30" />
                    </div>
                  </div>
                  <p className="text-[0.65rem] text-muted-foreground -mt-2">Distincte de l&apos;échéance de la carte, plus bas dans le formulaire.</p>

                  {opCategory === 'operation_commerciale' && (
                    <>
                      <div>
                        <label className="text-xs font-medium block mb-1">Mécanique de l&apos;opération</label>
                        <textarea value={opMecanique} onChange={e => setOpMecanique(e.target.value)} rows={2}
                          className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background resize-none focus:outline-none focus:ring-2 focus:ring-primary/30" />
                      </div>
                      <div>
                        <label className="text-xs font-medium block mb-1">CGV</label>
                        <textarea value={opCgv} onChange={e => setOpCgv(e.target.value)} rows={2}
                          className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background resize-none focus:outline-none focus:ring-2 focus:ring-primary/30" />
                      </div>
                      <div>
                        <label className="text-xs font-medium block mb-1">Exclusions</label>
                        <textarea value={opExclusions} onChange={e => setOpExclusions(e.target.value)} rows={2}
                          className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background resize-none focus:outline-none focus:ring-2 focus:ring-primary/30" />
                      </div>
                      <div>
                        <label className="text-xs font-medium block mb-1">Commentaires</label>
                        <textarea value={opCommentaires} onChange={e => setOpCommentaires(e.target.value)} rows={2}
                          className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background resize-none focus:outline-none focus:ring-2 focus:ring-primary/30" />
                      </div>
                    </>
                  )}

                  {opCategory === 'media_kit' && (
                    <>
                      <div>
                        <label className="text-xs font-medium block mb-1">Montant de l&apos;opération</label>
                        <input type="number" step="0.01" value={opMontant} onChange={e => setOpMontant(e.target.value)}
                          placeholder="€"
                          className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary/30" />
                      </div>
                      <div>
                        <label className="text-xs font-medium block mb-1">Référence(s) de l&apos;opération</label>
                        <input value={opReferences} onChange={e => setOpReferences(e.target.value)}
                          placeholder="Ex : REF-2026-08, REF-2026-09"
                          className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary/30" />
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          )}

          {/* Statut + Priorité */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-sm font-medium block mb-1.5">Statut</label>
              <select value={status} onChange={e => setStatus(e.target.value)}
                className="w-full border border-border rounded-xl px-3 py-2.5 text-sm bg-background focus:outline-none">
                {TASK_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label className="text-sm font-medium block mb-1.5">Priorité</label>
              <select value={priority} onChange={e => setPriority(e.target.value)}
                className="w-full border border-border rounded-xl px-3 py-2.5 text-sm bg-background focus:outline-none">
                {TASK_PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
          </div>

          {/* Département + Échéance */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-sm font-medium block mb-1.5">Département</label>
              <select value={deptId} onChange={e => setDeptId(e.target.value)}
                className="w-full border border-border rounded-xl px-3 py-2.5 text-sm bg-background focus:outline-none">
                {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </div>
            <div>
              <label className="text-sm font-medium block mb-1.5">Échéance</label>
              <input type="date" value={deadline} onChange={e => setDeadline(e.target.value)}
                className="w-full border border-border rounded-xl px-3 py-2.5 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
          </div>

          {/* Assignés */}
          <div>
            <button type="button" onClick={() => setShowAssignees(v => !v)}
              className="w-full flex items-center justify-between px-3 py-2.5 border border-border rounded-xl text-sm hover:bg-muted transition-colors">
              <span className="font-medium">
                {assigneeIds.length === 0 ? 'Assigner des collaborateurs' : `${assigneeIds.length} collaborateur(s) assigné(s)`}
              </span>
              {showAssignees ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {/* Avatars sélectionnés */}
            {assigneeIds.length > 0 && !showAssignees && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {selectedProfiles.map(p => (
                  <div key={p.id} className="flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs border"
                    style={{ borderColor: `${p.department?.color ?? '#94A3B8'}66`, color: p.department?.color }}>
                    <div className="w-5 h-5 rounded-full flex items-center justify-center text-white text-xs font-bold"
                      style={{ backgroundColor: p.department?.color ?? '#94A3B8' }}>
                      {getInitials(p.name)}
                    </div>
                    {p.name}
                    <button type="button" onClick={() => toggleAssignee(p.id)} className="opacity-60 hover:opacity-100">×</button>
                  </div>
                ))}
              </div>
            )}

            {showAssignees && (
              <div className="mt-2 border border-border rounded-xl overflow-hidden">
                {/* Recherche */}
                <div className="flex items-center gap-2 px-3 py-2 border-b border-border bg-muted/30">
                  <Search className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  <input value={search} onChange={e => setSearch(e.target.value)}
                    placeholder="Rechercher un collaborateur…"
                    className="flex-1 text-sm bg-transparent focus:outline-none"
                    autoFocus
                  />
                </div>

                {/* Liste par département */}
                <div className="max-h-52 overflow-y-auto">
                  {Object.entries(byDept).map(([deptName, profiles]) => (
                    <div key={deptName}>
                      <div className="px-3 py-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider bg-muted/20 sticky top-0">
                        {deptName}
                      </div>
                      {profiles.map(p => {
                        const selected = assigneeIds.includes(p.id)
                        return (
                          <button key={p.id} type="button" onClick={() => toggleAssignee(p.id)}
                            className="w-full flex items-center gap-3 px-3 py-2 hover:bg-muted/50 transition-colors text-left"
                          >
                            <div className="w-7 h-7 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0"
                              style={{ backgroundColor: p.department?.color ?? '#94A3B8' }}>
                              {getInitials(p.name)}
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-medium truncate">{p.name}</p>
                              <p className="text-xs text-muted-foreground capitalize">{p.role}</p>
                            </div>
                            <div className={`w-4 h-4 rounded border-2 flex items-center justify-center shrink-0 transition-all ${selected ? 'bg-primary border-primary' : 'border-border'}`}>
                              {selected && <span className="text-white text-xs font-bold">✓</span>}
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  ))}
                  {Object.keys(byDept).length === 0 && (
                    <p className="text-sm text-muted-foreground text-center py-4">Aucun résultat</p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Champs métier */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-sm font-medium block mb-1.5">Fournisseur / Client</label>
              <input value={fournisseur} onChange={e => setFournisseur(e.target.value)} placeholder="Optionnel"
                className="w-full border border-border rounded-xl px-3 py-2.5 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
            <div>
              <label className="text-sm font-medium block mb-1.5">Réf. Collection</label>
              <input value={refCollection} onChange={e => setRefCollection(e.target.value)} placeholder="Optionnel"
                className="w-full border border-border rounded-xl px-3 py-2.5 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
          </div>

          {/* Listes à cocher (groupées) */}
          <div>
            <label className="text-sm font-medium flex items-center gap-1.5 mb-1.5">
              <CheckSquare className="w-4 h-4" /> Listes à cocher
            </label>
            {checklist.length > 0 && (
              <div className="space-y-3 mb-2">
                {Object.entries(
                  checklist.reduce<Record<string, DraftChecklistItem[]>>((acc, item) => {
                    (acc[item.group] ??= []).push(item); return acc
                  }, {})
                ).map(([group, items]) => (
                  <div key={group} className="rounded-xl border border-border p-2.5">
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">{group}</p>
                    <div className="space-y-1">
                      {items.map(item => (
                        <div key={item.id} className="flex items-center gap-2 text-sm">
                          <span className="w-3.5 h-3.5 rounded border border-border shrink-0" />
                          <span className="flex-1 truncate">{item.title}</span>
                          <button type="button" onClick={() => removeChecklistItem(item.id)}
                            className="p-0.5 rounded hover:bg-muted text-muted-foreground hover:text-red-500 transition-colors">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="flex gap-2">
              <input
                value={newItemGroup}
                onChange={e => setNewItemGroup(e.target.value)}
                placeholder="Liste"
                className="w-28 border border-border rounded-xl px-3 py-2 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
              <input
                value={newItemTitle}
                onChange={e => setNewItemTitle(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addChecklistItem() } }}
                placeholder="Ajouter un élément à cocher…"
                className="flex-1 border border-border rounded-xl px-3 py-2 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
              <button type="button" onClick={addChecklistItem}
                className="px-3 py-2 rounded-xl border border-border hover:bg-muted transition-colors shrink-0">
                <Plus className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-muted-foreground mt-1">Change le nom de la liste pour créer plusieurs groupes (ex : Préparation, Validation).</p>
          </div>

          {/* Fichiers joints */}
          <div>
            <label className="text-sm font-medium flex items-center gap-1.5 mb-1.5">
              <Paperclip className="w-4 h-4" /> Fichiers
            </label>
            {files.length > 0 && (
              <div className="space-y-1 mb-2">
                {files.map((f, idx) => (
                  <div key={idx} className="flex items-center gap-2 text-sm rounded-lg border border-border px-2.5 py-1.5">
                    <Paperclip className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                    <span className="flex-1 truncate">{f.name}</span>
                    <span className="text-xs text-muted-foreground shrink-0">
                      {f.size < 1024 * 1024 ? `${(f.size / 1024).toFixed(0)} Ko` : `${(f.size / (1024 * 1024)).toFixed(1)} Mo`}
                    </span>
                    <button type="button" onClick={() => removeFile(idx)}
                      className="p-0.5 rounded hover:bg-muted text-muted-foreground hover:text-red-500 transition-colors">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <label className="flex items-center gap-2 rounded-xl border border-dashed border-border px-3 py-2.5 cursor-pointer hover:bg-muted transition-colors text-sm text-muted-foreground">
              <Paperclip className="w-4 h-4" />
              Ajouter des fichiers…
              <input ref={fileInputRef} type="file" multiple className="hidden" onChange={onPickFiles} />
            </label>
          </div>

          {/* Récurrence */}
          <div className="border-t border-border pt-4">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input type="checkbox" checked={isRecurring} onChange={e => setIsRecurring(e.target.checked)}
                className="w-4 h-4 rounded" style={{ accentColor: 'var(--accent)' }} />
              <span className="text-sm font-medium flex items-center gap-1.5">
                <Repeat className="w-4 h-4 text-muted-foreground" /> Répéter cette carte automatiquement
              </span>
            </label>
            {isRecurring && (
              <div className="mt-3 pl-6 space-y-3">
                <div>
                  <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Fréquence</label>
                  <select value={recFrequency} onChange={e => setRecFrequency(e.target.value)}
                    className="w-full mt-1 px-3 py-2 rounded-lg bg-muted/50 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-muted-foreground">
                    <option value="weekly">Chaque semaine</option>
                    <option value="monthly_day">Jour fixe du mois</option>
                    <option value="monthly_first">Premier jour ouvré du mois</option>
                    <option value="monthly_last">Dernier jour ouvré du mois</option>
                    <option value="daily">Chaque jour ouvré</option>
                  </select>
                </div>
                {recFrequency === 'weekly' && (
                  <div>
                    <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Jour</label>
                    <div className="grid grid-cols-5 gap-1.5 mt-1">
                      {['Lun', 'Mar', 'Mer', 'Jeu', 'Ven'].map((d, i) => (
                        <button key={i} type="button" onClick={() => setRecWeekday(i)}
                          className={`px-2 py-1.5 rounded-lg text-xs font-medium border transition-all ${recWeekday === i ? 'text-white border-transparent' : 'border-border hover:bg-muted'}`}
                          style={recWeekday === i ? { backgroundColor: 'var(--accent)' } : {}}>{d}</button>
                      ))}
                    </div>
                  </div>
                )}
                {recFrequency === 'monthly_day' && (
                  <div>
                    <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Jour du mois (1–31)</label>
                    <input type="number" min={1} max={31} value={recMonthDay} onChange={e => setRecMonthDay(Number(e.target.value))}
                      className="w-full mt-1 px-3 py-2 rounded-lg bg-muted/50 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-muted-foreground" />
                  </div>
                )}
                {/* Délai de création avant échéance */}
                <div>
                  <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Créer la carte combien de jours avant l'échéance ?</label>
                  <div className="flex items-center gap-2 mt-1">
                    <input type="number" min={0} max={60} value={recLeadDays} onChange={e => setRecLeadDays(Number(e.target.value))}
                      className="w-24 px-3 py-2 rounded-lg bg-muted/50 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-muted-foreground" />
                    <span className="text-sm text-muted-foreground">jours avant</span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">La carte apparaîtra dans le Kanban ce nombre de jours avant sa date. Avant ça, elle est seulement visible dans le calendrier.</p>
                </div>

                {/* Horizon de projection dans le calendrier */}
                <div>
                  <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Afficher dans le calendrier sur combien de mois ?</label>
                  <div className="flex items-center gap-2 mt-1">
                    <input type="number" min={1} max={36} value={recHorizon} onChange={e => setRecHorizon(e.target.value)} placeholder="Indéfini"
                      className="w-24 px-3 py-2 rounded-lg bg-muted/50 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-muted-foreground" />
                    <span className="text-sm text-muted-foreground">mois (vide = indéfini)</span>
                  </div>
                </div>

                <p className="text-xs text-muted-foreground">Aucune carte n'est créée maintenant : les occurrences apparaîtront dans le calendrier, et chaque carte arrivera dans le Kanban à l'approche de sa date.</p>
              </div>
            )}
          </div>

        </form>

        {/* Footer */}
        <div className="flex justify-between items-center gap-2 px-6 py-4 border-t border-border shrink-0">
          <button type="button" onClick={saveAsTemplate} disabled={savingTemplate || !title.trim()}
            className="inline-flex items-center gap-1.5 px-3 py-2.5 text-sm rounded-xl border border-border hover:bg-muted transition-colors disabled:opacity-50">
            <FileText className="w-4 h-4" />
            Enregistrer comme modèle
          </button>
          <div className="flex gap-2">
            <button type="button" onClick={onClose}
              className="px-4 py-2.5 text-sm rounded-xl border border-border hover:bg-muted transition-colors">
              Annuler
            </button>
            <button onClick={handleSubmit} disabled={loading || !title.trim()}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 text-sm rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors font-medium">
              <Plus className="w-4 h-4" />
              {loading ? 'Création…' : 'Créer la tâche'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
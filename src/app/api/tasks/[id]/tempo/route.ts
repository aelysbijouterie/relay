import { NextRequest, NextResponse } from 'next/server'
import { readSessionUserId } from '@/lib/session-cookie'
import { createAdminClient } from '@/lib/supabase/server'
import { requireTaskAccess } from '@/lib/tasks/access'
import { getActingContext } from '@/lib/boutique/session'
import { getTempoData, tempoConfig, upsertTempoOperation } from '@/lib/tempo/client'
import { buildCgvText, normalizeName, parseOperationName, sameEdition } from '@/lib/tempo/logic'
import { sanitizeFiche } from '@/lib/tempo/fiche'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const MIGRATION = 'Une étape manque : exécutez le SQL « 035_tempo_fiche » dans Supabase.'
const day = (d: unknown) => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : '')
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status })

async function guard(taskId: string) {
  const denied = await requireTaskAccess(taskId)
  if (denied) return denied
  const ctx = await getActingContext(createAdminClient(), readSessionUserId()!)
  return ctx.isBoutique ? fail('Réservé au siège', 403) : null
}

async function loadCard(taskId: string) {
  const supabase = createAdminClient()
  const { data, error } = await supabase.from('tasks')
    .select('id, title, op_category, op_date_debut, op_date_fin, op_mecanique, op_cgv, op_tempo')
    .eq('id', taskId).is('deleted_at', null).maybeSingle()
  return { supabase, card: data, error }
}

// GET : contenu de la fiche, lien éventuel avec Tempo et types d'opération disponibles.
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const no = await guard(params.id); if (no) return no
  const { supabase, card, error } = await loadCard(params.id)
  if (error) return fail(/op_tempo/.test(error.message) ? MIGRATION : error.message, 500)
  if (!card) return fail('Carte introuvable', 404)
  const fiche = sanitizeFiche(card.op_tempo)
  if (!card.op_tempo) fiche.cgv_magasin = card.op_cgv ?? ''

  const { data: link } = await supabase.from('tempo_links').select('tempo_operation_id').eq('task_id', params.id).maybeSingle()
  const cfg = tempoConfig()
  let types: string[] = []
  let blocked: string | null = cfg ? null : 'La liaison avec Tempo n’est pas configurée.'
  if (cfg && !link) {
    try {
      const data = await getTempoData()
      if (data.types) types = data.types
      else blocked = 'Tempo n’est pas encore à jour : l’envoi sera possible après sa mise en ligne.'
    } catch (e) { blocked = e instanceof Error ? e.message : 'Tempo injoignable' }
  }
  return NextResponse.json({
    nom: parseOperationName(card.title), date_debut: day(card.op_date_debut), date_fin: day(card.op_date_fin), mecanique: card.op_mecanique ?? '',
    fiche, types, blocked,
    url: link && cfg ? `${cfg.url}/operation/${link.tempo_operation_id}` : null, linked: !!link,
  }, { headers: { 'Cache-Control': 'no-store' } })
}

// POST { nom, date_debut, date_fin, mecanique, fiche, send } : enregistre la fiche sur la carte, puis (send) crée l'opération dans Tempo.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const no = await guard(params.id); if (no) return no
  const body = await req.json().catch(() => ({}))
  const nom = String(body.nom ?? '').trim().slice(0, 200)
  const debut = day(body.date_debut), fin = day(body.date_fin)
  const mecanique = String(body.mecanique ?? '').trim().slice(0, 5000)
  const fiche = sanitizeFiche(body.fiche)
  if (debut && fin && fin < debut) return fail('La date de fin est avant la date de début.')
  if (body.send && (nom.length < 3 || !debut || !fin)) return fail('Renseignez le nom, la date de début et la date de fin.')

  const { supabase, card, error } = await loadCard(params.id)
  if (error) return fail(/op_tempo/.test(error.message) ? MIGRATION : error.message, 500)
  if (!card || card.op_category !== 'operation_commerciale') return fail('Cette carte n’est pas une opération commerciale.', 404)
  const { data: links, error: linkErr } = await supabase.from('tempo_links').select('task_id, tempo_operation_id')
  if (linkErr) return fail(linkErr.message, 500)
  if ((links ?? []).some(l => l.task_id === params.id)) return fail('Cette opération est déjà dans Tempo : modifiez-la là-bas.', 409)

  const cgv = buildCgvText(fiche.cgv_magasin, fiche.cgv_web)
  const { error: saveErr } = await supabase.from('tasks').update({
    op_date_debut: debut || null, op_date_fin: fin || null, op_mecanique: mecanique || null, op_cgv: cgv || null,
    op_tempo: fiche, updated_at: new Date().toISOString(),
  }).eq('id', params.id)
  if (saveErr) return fail(saveErr.message, 500)
  if (!body.send) return NextResponse.json({ ok: true, message: 'Fiche enregistrée' })

  try {
    const data = await getTempoData()
    if (!data.types) return fail('Tempo n’est pas encore à jour : la fiche est enregistrée, réessayez après sa mise en ligne.', 503)
    const taken = new Set((links ?? []).map(l => l.tempo_operation_id))
    // Une opération de même nom et même édition existe déjà dans Tempo : on relie, sans créer de doublon.
    const existing = data.operations.find(o => !taken.has(o.id) && (o.relays_task_id === params.id
      || (normalizeName(o.nom) === normalizeName(nom) && sameEdition({ debut, fin }, { debut: o.date_debut, fin: o.date_fin }))))
    const { id } = await upsertTempoOperation({
      relays_task_id: params.id, tempo_operation_id: existing?.id, nom, date_debut: debut, date_fin: fin, mecanique: mecanique || null,
      relays: { date_debut: debut, date_fin: fin, conflit: null }, fiche,
    })
    const { error: upErr } = await supabase.from('tempo_links').upsert({ task_id: params.id, tempo_operation_id: id, synced_at: new Date().toISOString() }, { onConflict: 'task_id' })
    if (upErr) return fail(`Opération envoyée, mais le lien n’a pas été enregistré (${upErr.message}).`, 500)
    return NextResponse.json({ ok: true, message: existing
      ? 'Cette opération existait déjà dans Tempo : la carte y est reliée, sans rien modifier dans Tempo.'
      : 'Opération créée dans Tempo' })
  } catch (e) { return fail(e instanceof Error ? e.message : 'Tempo injoignable', 502) }
}

-- Fiche « Tempo » remplie sur une carte Opération commerciale (bouton « Envoyer vers Tempo »)
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS op_tempo JSONB;
NOTIFY pgrst, 'reload schema';

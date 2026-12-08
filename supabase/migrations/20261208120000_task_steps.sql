-- Pasos de cada tarea, en orden: [{ "id": "...", "title": "...", "done": false }, ...].
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS steps jsonb NOT NULL DEFAULT '[]'::jsonb;

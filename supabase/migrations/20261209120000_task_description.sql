-- Descripción libre de cada tarea (el tablero solo muestra el título).
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '';

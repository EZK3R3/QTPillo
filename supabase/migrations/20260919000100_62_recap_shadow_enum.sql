-- QTPillo · migración 62 · estado shadow (forward-only)
begin;

alter type public.estado_senal add value if not exists 'shadow';

commit;

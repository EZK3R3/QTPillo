-- =============================================================================
-- QTPillo · test 97 · retención de la placa OCR del vehículo objetivo
-- Cubre CA-neuralmask-plate-recognizer-produccion · valida lote 99
-- Garantía: la placa que la lectura OCR escribe en la ficha del vehículo
-- objetivo (`vehiculos_reporte.placa`) se anula cuando la política de retención
-- purga el expediente del reporte; no sobrevive a la retención. La ficha y la
-- cadena de custodia siguen existiendo.
-- =============================================================================
begin;
select * from no_plan();

-- ── Identidad mínima del autor ──────────────────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000',
        '97000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
        'ocr_retencion@t97.test', now(), now())
on conflict (id) do nothing;

-- ── Reporte + evidencia original ────────────────────────────────────────────
-- `reportes_antes_insert` fija el estado en `recibido`; se transiciona por la
-- máquina de estados hasta `descartado`, que sí admite la transición a
-- `purgado` cuando la política de retención lo alcanza.
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('97000000-0000-4000-8000-0000000000aa','97000000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null));

update public.reportes set estado = 'en_analisis'
 where id = '97000000-0000-4000-8000-0000000000aa';
update public.reportes set estado = 'descartado'
 where id = '97000000-0000-4000-8000-0000000000aa';

insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                               tamano_bytes, sha256_servidor)
values ('97000000-0000-4000-8000-0000000000e1','97000000-0000-4000-8000-0000000000aa',
        'original', 1, 'evidencias-originales',
        '97000000-0000-4000-8000-000000000001/97000000-0000-4000-8000-0000000000aa/97000000-0000-4000-8000-0000000000e1.jpg',
        'image/jpeg', 500000, repeat('ab', 32));

-- ── Ficha objetivo con la placa leída y el modelo del catálogo (lote 99) ─────
insert into public.vehiculos_reporte
  (reporte_id, evidencia_id, es_objetivo, bbox, placa, placa_confianza, modelo_ocr_id)
values ('97000000-0000-4000-8000-0000000000aa','97000000-0000-4000-8000-0000000000e1',
        true, '[0.4,0.4,0.2,0.2]'::jsonb, 'ABC123', 0.92,
        (select id from public.modelos_ia where clave = 'ocr-plate-recognizer'));

select ok(
  (select placa = 'ABC123' from public.vehiculos_reporte
    where reporte_id = '97000000-0000-4000-8000-0000000000aa' and es_objetivo),
  'fixture: la placa OCR queda registrada antes de la purga');

-- Envejecer 400 días: la política `expediente` (365 días) lo alcanza.
update public.reportes
   set decision_final_en = now() - interval '400 days',
       estado_cambiado_en = now() - interval '400 days'
 where id = '97000000-0000-4000-8000-0000000000aa';

select lives_ok(
  $$select public.ejecutar_retencion(true)$$,
  'ejecutar_retencion(simular := true) corre sin red');

select is(
  (select estado from public.reportes
    where id = '97000000-0000-4000-8000-0000000000aa'),
  'purgado'::public.estado_reporte,
  'el expediente a 400 días queda purgado');

select ok(
  (select placa is null from public.vehiculos_reporte
    where reporte_id = '97000000-0000-4000-8000-0000000000aa' and es_objetivo),
  'la placa leída por OCR se anula al purgar el expediente');

select ok(
  (select exists (
    select 1 from public.vehiculos_reporte
     where reporte_id = '97000000-0000-4000-8000-0000000000aa' and es_objetivo)),
  'la ficha del vehículo objetivo no se borra, solo se anula la placa');

select * from finish();
rollback;

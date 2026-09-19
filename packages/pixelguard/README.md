# packages/pixelguard — motor anti-fraude (paquete Python puro)

**Estado**: núcleo puro con composición pública, fixtures simulados y contrato validado. Paquete `qtpillo_pixelguard`, gestor `uv`. Dueño: `QTPILLO-PIPELINE-EXPERT`.

## Qué es y qué no es

PixelGuard **decide cómo se mide el fraude** sobre mediciones preparadas: normalización, ponderación de dos niveles, renormalización, vetos, piso de señales y agregación multiimagen. La evaluación de integridad recibe hechos locales serializables mediante `evaluar_integridad`; no lee bytes ni ejecuta proveedores, modelos, embeddings, runtime ni reintentos. Tampoco persiste ni conoce la base de datos.

## Contrato

| lado | qué | dónde está definido |
|---|---|---|
| Entrada | imágenes en memoria (originales), metadatos del reporte (`origen_captura`, GPS del navegador, `precision_gps_m`, `capturado_en`, `cliente_version`, `fingerprint_dispositivo`, `hash_cliente` por evidencia), contexto externo ya consultado (clima, sol, OSM), `near_duplicates` consultado por el Worker mediante `buscar_near_duplicates_ca5` y **el perfil de ejecución** (`perfil_por_id(perfil_ejecucion_id)`: pipeline, pesos, umbrales, bandas, regla de agregación, modelos por etapa) | tipos Pydantic de este paquete (`src/qtpillo_pixelguard/contratos.py`) |
| Salida | `resultado_antifraude.v1`: por evidencia, cada señal con `estado_evaluacion`, `valor`, `puntaje`, `confianza`, `peso_nominal`, `peso` efectivo, `umbral_aplicado`, `modelo_id`, `explicacion`, `detalle`; score por evidencia con vetos y omitidas; agregación del reporte (mínimo con consenso, `revision_sugerida`, `evidencia_determinante_id`); etapas con latencias y motivos de omisión; embeddings; artefactos (mapa forense) | [`packages/contracts/schemas/resultado_antifraude.v1.json`](../contracts/schemas/resultado_antifraude.v1.json) |

## Reglas que ya aplican

1. **Nada cableado.** Umbrales, pesos, compuertas, piso, bandas, regla de agregación y versiones de modelo vienen del perfil. Una constante numérica de scoring en el código es un error.
2. **Señales de ámbito reporte se miden una vez y se replican por evidencia**, con la renormalización propia de cada foto.
3. **Política de señales**: una `bloqueante` que no pueda calcularse hace la corrida `incompleta` (el worker reintenta); una `degradante` o `informativa` se omite con motivo y se renormaliza.
4. **Piso de señales**: por debajo de `minimo_senales` o sin una familia obligatoria, no se emite score (`senales_insuficientes`).
5. **Score ≠ probabilidad**: `probabilidad_fraude` solo se rellena si el perfil está calibrado; con el perfil heurístico va `null`.
6. **Licencias permisivas** únicamente; prohibido Ultralytics (AGPL). Cada modelo usado tiene fila en `modelos_ia` y su `modelo_id` viaja en cada señal.
7. `tests/` usa fixtures deterministas en memoria y perfiles JSON; la validación del resultado contra el esquema forma parte de los tests.

La API pública `componer_corrida` conecta etapas, cálculo por evidencia, agregación y validación. `evaluar_near_duplicates` solo consume candidatos ya filtrados por SQL: una consulta vacía y exitosa vale `0.0/1.0`, pero un timeout o fallo queda `fallida`. Una señal bloqueante fallida devuelve `OutcomeCorrida(estado="incompleta")` con un error saneado y sin score; no se fabrica un resultado parcial.

## Estructura base creada

Los módulos implementan únicamente cálculo sobre mediciones preparadas. No ejecutan señales, modelos, embeddings, runtime ni acceso a recursos externos. Véase el [mapa de componentes](../../docs/arquitectura/estructura-componentes.md).

```
src/qtpillo_pixelguard/
  contratos.py        entrada/salida (Pydantic generados o alineados con contracts)
  perfil.py           lectura y validación del perfil de ejecución
     senales/            evaluadores puros de integridad, contexto y near-duplicates
    embeddings.py       validación y fase pura de huellas (sin I/O)
  normalizacion.py    rampa, escalón de tres estados, identidad
  score.py            ponderación de dos niveles, renormalización, vetos, banda
  agregacion.py       mínimo con consenso, evidencia determinante, revision_sugerida
  pipeline.py         orden de etapas, compuertas condicionales, latencias
tests/
```

## Frontera de integridad

`HechosInspeccion` contiene únicamente formato, MIME, tamaño, dimensiones,
legibilidad, procedencia y metadatos ya recibidos. `evaluar_integridad` produce
mediciones determinísticas para formato, tamaño, dimensiones, procedencia y
coherencia. Un original ausente, ilegible o incompatible no se convierte en un
valor por defecto; el worker debe tratarlo como incompleto o reintentable según
el tipo de fallo. Los detalles se sanea y acotan antes de entregarlos al motor.

Este CA no añade OCR, Plate Recognizer, otros workers, proveedores externos,
Storage, persistencia final, runtime especializado, métricas productivas,
pesos, umbrales ni cambios al schema canónico.

## Recaptura v7: shadow sin influencia

`moire_fft` es una señal observable del productor Worker propio
`recaptura_fft_cpu.v1`. PixelGuard acepta `estado_evaluacion=shadow` con causa
solo en `detalle`; `motivo_omision` permanece `null` y todos los campos de score
son cero/nulos. La matriz metamórfica de indicador alto, bajo, abstención, fallo
y ausencia exige score, pesos participantes, vetos, banda, agregación y revisión
idénticos. CA7 no calibra ni activa la señal: CA10 decide esa transición.

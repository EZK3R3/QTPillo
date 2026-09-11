# packages/pixelguard — motor anti-fraude (paquete Python puro)

**Estado**: contrato definido; código pendiente (primer change de implementación tras el modelo de datos). Paquete `qtpillo_pixelguard`, gestor `uv`. Dueño: `QTPILLO-PIPELINE-EXPERT`.

## Qué es y qué no es

PixelGuard **decide cómo se mide el fraude**: implementa los 7 frentes y las 17 señales de [`docs/arquitectura/sistema-antifraude.md`](../../docs/arquitectura/sistema-antifraude.md), la normalización, la ponderación de dos niveles, la renormalización, los vetos, el piso de señales y la agregación multiimagen. **No** persiste nada, **no** conoce la base de datos y **no** decide sobre el expediente. Quien lo invoca (el worker) persiste su resultado; la base lo valida con triggers.

## Contrato

| lado | qué | dónde está definido |
|---|---|---|
| Entrada | imágenes en memoria (originales), metadatos del reporte (`origen_captura`, GPS del navegador, `precision_gps_m`, `capturado_en`, `cliente_version`, `fingerprint_dispositivo`, `hash_cliente` por evidencia), contexto externo ya consultado (clima, sol, OSM), vecinos de duplicados (`buscar_near_duplicates`) y **el perfil de ejecución** (`perfil_por_id(perfil_ejecucion_id)`: pipeline, pesos, umbrales, bandas, regla de agregación, modelos por etapa) | tipos Pydantic de este paquete (`src/qtpillo_pixelguard/contratos.py`) |
| Salida | `resultado_antifraude.v1`: por evidencia, cada señal con `estado_evaluacion`, `valor`, `puntaje`, `confianza`, `peso_nominal`, `peso` efectivo, `umbral_aplicado`, `modelo_id`, `explicacion`, `detalle`; score por evidencia con vetos y omitidas; agregación del reporte (mínimo con consenso, `revision_sugerida`, `evidencia_determinante_id`); etapas con latencias y motivos de omisión; embeddings; artefactos (mapa forense) | [`packages/contracts/schemas/resultado_antifraude.v1.json`](../contracts/schemas/resultado_antifraude.v1.json) |

## Reglas que ya aplican

1. **Nada cableado.** Umbrales, pesos, compuertas, piso, bandas, regla de agregación y versiones de modelo vienen del perfil. Una constante numérica de scoring en el código es un error.
2. **Señales de ámbito reporte se miden una vez y se replican por evidencia**, con la renormalización propia de cada foto.
3. **Política de señales**: una `bloqueante` que no pueda calcularse hace la corrida `incompleta` (el worker reintenta); una `degradante` o `informativa` se omite con motivo y se renormaliza.
4. **Piso de señales**: por debajo de `minimo_senales` o sin una familia obligatoria, no se emite score (`senales_insuficientes`).
5. **Score ≠ probabilidad**: `probabilidad_fraude` solo se rellena si el perfil está calibrado; con el perfil heurístico va `null`.
6. **Licencias permisivas** únicamente; prohibido Ultralytics (AGPL). Cada modelo usado tiene fila en `modelos_ia` y su `modelo_id` viaja en cada señal.
7. Probable sin base: `tests/` usa fixtures de imágenes y perfiles JSON; la validación del resultado contra el esquema forma parte de los tests.

## Estructura base creada

Los archivos siguientes existen como módulos con docstrings; no implementan cálculo ni tipos todavía. `tests/README.md` describe la aceptación futura, sin pruebas de negocio ejecutables. Véase el [mapa de componentes](../../docs/arquitectura/estructura-componentes.md).

```
src/qtpillo_pixelguard/
  contratos.py        entrada/salida (Pydantic generados o alineados con contracts)
  perfil.py           lectura y validación del perfil de ejecución
  senales/            una función por señal (17), cada una devuelve valor crudo + confianza + detalle
  normalizacion.py    rampa, escalón de tres estados, identidad
  score.py            ponderación de dos niveles, renormalización, vetos, banda
  agregacion.py       mínimo con consenso, evidencia determinante, revision_sugerida
  pipeline.py         orden de etapas, compuertas condicionales, latencias
tests/
```

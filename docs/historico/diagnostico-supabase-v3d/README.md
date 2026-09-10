# Diagnóstico histórico de Supabase sobre v3d

**Estado: histórico, parcial y sustituido como referencia de desarrollo.** Los siete archivos de esta carpeta proceden del commit `d118036` de Juan Saez, integrado en `development` mediante `b5569f6`. Se trasladaron desde `.temp/NeuralMask/diagnostico-supabase/` sin modificar su contenido, para conservar su procedencia sin convertir temporales en documentación vigente.

El diagnóstico del 9 de septiembre de 2026 comparaba expectativas del árbol `7b7d313` y no pudo consultar Supabase remoto. No demuestra presencia, ausencia ni divergencia del remoto. Sus instrucciones, rutas antiguas, inventarios y severidades no son un plan de implementación para la base canónica.

La revisión encontró dos SHA-256 incorrectos, conteos desconocidos representados como cero y cifras de comprobaciones/archivos no reconciliadas. **No usar `00-baseline.json` como manifiesto de integridad confiable.** Los errores originales se conservan para no reescribir la evidencia; los detalles y hashes contrastados están en el [análisis de integración](../../REVISION-DEVELOPMENT-2026-09-10.md).

Para implementar, leer [desarrollo](../../desarrollo.md), [arquitectura](../../arquitectura/arquitectura.md), [modelo canónico](../../arquitectura/modelo-datos.md), [NeuroCNT](../../arquitectura/neurocnt.md) e [instalación](../../instalacion.md). El término NeuralMask en estos archivos nombra una capacidad propuesta de redacción de imágenes; este aporte no implementó un módulo, servicio ni contrato nuevo.

Un nuevo diagnóstico debe generarse desde el commit a desplegar, usar IDs de comprobación únicos y conteos desconocidos `null`, adjuntar comandos/resultados reproducibles y distinguir pruebas locales de lecturas remotas. No se deben actualizar estos archivos históricos para aparentar una verificación posterior.

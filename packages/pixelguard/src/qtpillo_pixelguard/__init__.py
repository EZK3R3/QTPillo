"""Motor anti-fraude de QTPillo (PixelGuard).

Contrato: recibe imágenes, metadatos del reporte, contexto externo, vecinos de duplicados y el
perfil de ejecución vigente; devuelve un `resultado_antifraude.v1` (packages/contracts/schemas/).
No conoce la base de datos. Ningún umbral, peso ni orden de etapas vive en este código: todo
llega en el perfil.
"""

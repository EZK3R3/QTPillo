"""Almacenamiento de objetos fuera de Supabase: la API S3 de Cloudflare R2 con firma SigV4 propia.

``sigv4`` es la firma pura (``hmac`` + ``hashlib``, sin red) y ``r2`` el cliente mínimo sobre httpx que la usa.
Ninguno de los dos conoce el dataset: las claves de objeto y su contenido los decide
``qtpillo_worker.exportacion_entrenamiento``.
"""

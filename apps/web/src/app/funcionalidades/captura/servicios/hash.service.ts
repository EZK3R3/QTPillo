import { Injectable } from '@angular/core';

export type DatosHash = Blob | ArrayBuffer | Uint8Array | string;

async function aBytes(datos: DatosHash): Promise<ArrayBuffer | Uint8Array> {
  if (typeof datos === 'string') return new TextEncoder().encode(datos);
  if (datos instanceof ArrayBuffer || datos instanceof Uint8Array) return datos;
  if (typeof datos.arrayBuffer === 'function') return datos.arrayBuffer();
  return new Response(datos).arrayBuffer();
}

/**
 * SHA-256 en hexadecimal minúsculo con WebCrypto. Sobre un Blob hashea EXACTAMENTE los bytes que
 * se suben; sobre un texto, su codificación UTF-8 (igual que `digest(text, 'sha256')` en la base).
 */
export async function sha256Hex(datos: DatosHash): Promise<string> {
  const bytes = await aBytes(datos);
  const copia = bytes instanceof Uint8Array ? new Uint8Array(bytes) : bytes;
  const digest = await crypto.subtle.digest('SHA-256', copia);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

@Injectable({ providedIn: 'root' })
export class HashService {
  sha256Hex(datos: DatosHash): Promise<string> {
    return sha256Hex(datos);
  }
}

import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { create } from 'qrcode';

export interface TrazoQr {
  /** Lado del símbolo en módulos, incluida la zona de silencio. */
  readonly lado: number;
  /** Trazo SVG: un cuadrado de 1×1 por módulo oscuro. */
  readonly d: string;
}

/**
 * Matriz QR (`qrcode.create`, corrección M) convertida en un único `<path>`. Sin canvas, sin data
 * URL y sin HTML inyectado: la vista solo enlaza el atributo `d`.
 */
export function trazarQr(valor: string, margen = 2): TrazoQr {
  const { modules } = create(valor, { errorCorrectionLevel: 'M' });
  const n = modules.size;
  const partes: string[] = [];
  for (let fila = 0; fila < n; fila++) {
    for (let col = 0; col < n; col++) {
      if (modules.get(fila, col)) partes.push(`M${col + margen} ${fila + margen}h1v1h-1z`);
    }
  }
  return { lado: n + margen * 2, d: partes.join('') };
}

/** Código QR accesible (§8.3): SVG nítido, oscuro sobre claro en ambos temas para que siempre escanee. */
@Component({
  selector: 'qx-qr-codigo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg
      [attr.viewBox]="'0 0 ' + trazo().lado + ' ' + trazo().lado"
      [attr.width]="tamano()"
      [attr.height]="tamano()"
      role="img"
      [attr.aria-label]="etiqueta()"
      shape-rendering="crispEdges"
      data-testid="qr-codigo"
      [attr.data-valor]="valor()"
    >
      <rect class="fondo" x="0" y="0" [attr.width]="trazo().lado" [attr.height]="trazo().lado" />
      <path class="modulos" [attr.d]="trazo().d" />
    </svg>
  `,
  styles: `
    :host { display: inline-flex; line-height: 0; }
    svg { border-radius: var(--qx-radius-sm); }
    .fondo { fill: var(--qx-white); }
    .modulos { fill: var(--qx-dark); }
  `,
})
export class QrCodigoComponent {
  readonly valor = input.required<string>();
  readonly tamano = input(160);
  readonly etiqueta = input('Código QR');

  protected readonly trazo = computed(() => trazarQr(this.valor()));
}
